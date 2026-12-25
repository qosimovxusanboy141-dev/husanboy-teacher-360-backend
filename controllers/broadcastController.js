/**
 * Ilova ichidagi xabarlar (matn + 1 daqiqagacha ovoz) va "o'qildi" belgisi.
 *  POST /api/bc            (ustoz/rahbar) { groups[], roles['student'|'parent'], user_ids[], text, voice:'data:audio/...;base64,..', sec }
 *  GET  /api/bc/inbox      (hamma) — menga kelganlar
 *  POST /api/bc/:id/read   (qabul qiluvchi)
 *  GET  /api/bc/:id/voice  (qabul qiluvchi, yuboruvchi, rahbar)
 *  GET  /api/bc/sent       (ustoz — o'zinikilar, rahbar — hammasi) + kim o'qidi / o'qimadi
 *  DELETE /api/bc/:id      (yuboruvchi yoki rahbar)
 * Ustoz faqat o'z guruhlariga yozadi. Rahbar hamma narsani ko'radi.
 */
const Broadcast = require('../models/Broadcast');
const User = require('../models/User');
const { emit } = require('../lib/events');
const { ACTIVE } = require('../lib/pause');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('bc xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const isAdmin = (req) => req.user.role === 'admin';
const MAX_VOICE = 900 * 1024;
const VOICE_RE = /^data:(audio\/(?:webm|ogg|mp4|mpeg|aac|x-m4a|wav))(?:;codecs=[\w.,-]+)?;base64,([A-Za-z0-9+/=]+)$/;
const RL = { student: "o'quvchilar", parent: 'ota-onalar' };

const send = wrap(async (req, res) => {
  const b = req.body || {};
  const text = String(b.text || '').trim().slice(0, 1000);
  let voice = null;
  if (b.voice) {
    const m = VOICE_RE.exec(String(b.voice));
    if (!m) return res.status(400).json({ message: "Ovoz formati noto'g'ri" });
    const data = Buffer.from(m[2], 'base64');
    if (data.length > MAX_VOICE) return res.status(413).json({ message: 'Ovoz juda katta (1 daqiqagacha)' });
    const sec = Math.round(Number(b.sec) || 0);
    if (sec > 62) return res.status(400).json({ message: 'Ovozli xabar 1 daqiqagacha' });
    voice = { mime: m[1], data, sec };
  }
  if (!text && !voice) return res.status(400).json({ message: 'Xabar bo\'sh' });
  const mine = (req.user.teacher_groups || []).map(String);
  const groups = (Array.isArray(b.groups) ? b.groups : []).map(String).filter((g) => isAdmin(req) || mine.includes(g)).slice(0, 30);
  const roles = (Array.isArray(b.roles) ? b.roles : []).filter((r) => r === 'student' || r === 'parent');
  const ids = new Set();
  let label = '';
  if (groups.length && roles.length) {
    const studs = await User.find({ role: 'student', group_name: { $in: groups }, status: ACTIVE }).select('_id').lean();
    if (roles.includes('student')) studs.forEach((s) => ids.add(String(s._id)));
    if (roles.includes('parent')) (await User.find({ role: 'parent', children: { $in: studs.map((s) => s._id) } }).select('_id').lean()).forEach((u) => ids.add(String(u._id)));
    label = `${groups.join(', ')} · ${roles.map((r) => RL[r]).join(' va ')}`;
  }
  const sids = (Array.isArray(b.students) ? b.students : []).filter(isId).slice(0, 100);
  if (sids.length && roles.length) {
    const st = await User.find({ _id: { $in: sids }, role: 'student', ...(isAdmin(req) ? {} : { group_name: { $in: mine } }) }).select('_id full_name').lean();
    if (roles.includes('student')) st.forEach((s) => ids.add(String(s._id)));
    if (roles.includes('parent')) (await User.find({ role: 'parent', children: { $in: st.map((s) => s._id) } }).select('_id').lean()).forEach((u) => ids.add(String(u._id)));
    if (!label && st.length) label = (st.length === 1 ? st[0].full_name : `${st.length} o'quvchi`) + (roles.includes('parent') ? (roles.includes('student') ? ' va ota-onasi' : ' (ota-onasi)') : '');
  }
  const uids = (Array.isArray(b.user_ids) ? b.user_ids : []).filter(isId).slice(0, 100);
  if (uids.length) {
    const users = await User.find({ _id: { $in: uids }, role: { $in: ['student', 'parent', 'teacher', 'admin'] } }).select('_id role group_name children full_name').lean();
    for (const u of users) {
      if (String(u._id) === String(req.user._id)) continue;
      if (!isAdmin(req)) {
        // ustoz: faqat o'z guruhidagi o'quvchi yoki uning ota-onasi, yoki rahbar
        if (u.role === 'student' && !mine.includes(u.group_name)) continue;
        if (u.role === 'parent') { const ok = await User.exists({ _id: { $in: u.children || [] }, group_name: { $in: mine } }); if (!ok) continue; }
        if (u.role === 'teacher') continue;
      }
      ids.add(String(u._id));
    }
    if (!label) label = users.length === 1 ? users[0].full_name : `${ids.size} kishi`;
  }
  if (!ids.size) return res.status(400).json({ message: 'Qabul qiluvchi tanlanmagan yoki ruxsat yo\'q' });
  const doc = await Broadcast.create({ by: req.user._id, by_name: req.user.full_name || '', by_role: req.user.role, groups, roles, label, text, voice, has_voice: !!voice, to: [...ids] });
  await emit({ type: voice ? 'voice' : 'message', actor: req.user, to: [...ids], group: groups[0] || null, title: `${req.user.full_name || 'Ustoz'}: ${voice ? 'ovozli xabar' : 'yangi xabar'}`, body: text.slice(0, 200), data: { bc: String(doc._id) } });
  res.status(201).json({ ok: true, id: String(doc._id), to: ids.size });
});

const view = (d, me) => ({ id: String(d._id), by: d.by_name, by_role: d.by_role, label: d.label, text: d.text, voice: !!d.has_voice, sec: d.voice ? d.voice.sec : 0, at: d.createdAt, read: (d.read || []).some((r) => String(r.user) === String(me)) });

const inbox = wrap(async (req, res) => {
  const rows = await Broadcast.find({ to: req.user._id }).select('-voice.data -to').sort({ createdAt: -1 }).limit(60).lean();
  res.status(200).json({ messages: rows.map((d) => view(d, req.user._id)), unread: rows.filter((d) => !(d.read || []).some((r) => String(r.user) === String(req.user._id))).length });
});

const markRead = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Topilmadi' });
  await Broadcast.updateOne({ _id: req.params.id, to: req.user._id, 'read.user': { $ne: req.user._id } }, { $push: { read: { user: req.user._id, at: new Date() } } });
  res.status(200).json({ ok: true });
});

const voice = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).end();
  const d = await Broadcast.findById(req.params.id).select('voice by to').lean();
  if (!d || !d.voice || !d.voice.data) return res.status(404).end();
  const me = String(req.user._id);
  if (!isAdmin(req) && String(d.by) !== me && !(d.to || []).some((x) => String(x) === me)) return res.status(403).end();
  res.set('Content-Type', d.voice.mime || 'audio/webm');
  res.set('Cache-Control', 'private, max-age=86400');
  res.send(Buffer.from(d.voice.data.buffer || d.voice.data));
});

const sent = wrap(async (req, res) => {
  const q = isAdmin(req) ? {} : { by: req.user._id };
  const rows = await Broadcast.find(q).select('-voice.data').sort({ createdAt: -1 }).limit(50).lean();
  const ids = [...new Set(rows.flatMap((d) => d.to.map(String)))];
  const names = new Map((await User.find({ _id: { $in: ids } }).select('full_name role').lean()).map((u) => [String(u._id), `${u.full_name}${u.role === 'parent' ? ' (ota-ona)' : ''}`]));
  res.status(200).json({ messages: rows.map((d) => {
    const rd = new Set((d.read || []).map((r) => String(r.user)));
    return { ...view(d, req.user._id), mine: String(d.by) === String(req.user._id), total: d.to.length, read_count: rd.size,
      readers: d.to.filter((x) => rd.has(String(x))).map((x) => names.get(String(x)) || '—'), unread: d.to.filter((x) => !rd.has(String(x))).map((x) => names.get(String(x)) || '—') };
  }) });
});

const remove = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Topilmadi' });
  const q = isAdmin(req) ? { _id: req.params.id } : { _id: req.params.id, by: req.user._id };
  const r = await Broadcast.deleteOne(q);
  res.status(r.deletedCount ? 200 : 404).json({ ok: !!r.deletedCount });
});

module.exports = { send, inbox, markRead, voice, sent, remove };
