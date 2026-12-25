const mongoose = require('mongoose');
const User = require('../models/User');
const Honor = require('../models/Honor');
const H = require('../lib/honors');
const D = require('../lib/dayStatus');
const { emit } = require('../lib/events');
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error('honor xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); });
const isId = (x) => mongoose.isValidObjectId(x);

/** Bugungi qahramonlar (hamma rollar uchun bir xil, faqat ijobiy) */
const today = wrap(async (req, res) => {
  const list = await H.current();
  const next = (() => { const n = D.tashkentNow(); const d = n.hour >= 21 ? D.addDays(n.date, 1) : n.date; return H.bnd(d); })();
  res.status(200).json({ honors: list, next_at: next });
});

/** Bitta o'quvchining unvonlari (o'zi, ota-onasi, ustozi, rahbar) */
const ofUser = wrap(async (req, res) => {
  const id = req.params.id === 'me' ? String(req.user._id) : req.params.id;
  if (!isId(id)) return res.status(400).json({ message: "ID noto'g'ri" });
  const u = req.user, st = await User.findById(id).select('role group_name').lean();
  if (!st || st.role !== 'student') return res.status(404).json({ message: 'Topilmadi' });
  const ok = String(u._id) === id || u.role === 'admin' || (u.role === 'parent' && (u.children || []).map(String).includes(id)) || (u.role === 'teacher' && (u.teacher_groups || []).includes(st.group_name));
  if (!ok) return res.status(403).json({ message: "Ruxsat yo'q" });
  const rows = await Honor.find({ user: id, revoked: { $ne: true } }).sort({ from: -1 }).limit(200).lean();
  const counts = {};
  for (const h of rows) counts[h.kind] = (counts[h.kind] || 0) + 1;
  res.status(200).json({ counts, recent: rows.slice(0, 20).map((h) => ({ kind: h.kind, label: H.LABEL[h.kind], from: h.from, value: h.value, note: h.note, by: h.by_name, group: h.group_name.startsWith('u:') ? '' : h.group_name })), labels: H.LABEL });
});

/** Ustoz tanlovi: ustoz har guruhiga haftada bir marta beradi (harakati uchun) */
const teacherChoice = wrap(async (req, res) => {
  const { student_id } = req.body || {};
  const note = String((req.body || {}).note || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!isId(student_id)) return res.status(400).json({ message: "O'quvchini tanlang" });
  if (note.length < 3) return res.status(400).json({ message: 'Nima uchun? (qisqa izoh yozing)' });
  const st = await User.findById(student_id).select('full_name group_name role status share_off program').lean();
  if (!st || st.role !== 'student' || require('../lib/pause').OFF.includes(st.status)) return res.status(404).json({ message: "O'quvchi topilmadi" });
  if (req.user.role === 'teacher' && !(req.user.teacher_groups || []).includes(st.group_name)) return res.status(403).json({ message: 'Bu o\'quvchi sizning guruhingizda emas' });
  if (st.share_off) return res.status(400).json({ message: "Ota-onasi unvonlarda ko'rsatishni o'chirgan" });
  const weekAgo = new Date(Date.now() - 7 * 864e5);
  if (await Honor.exists({ kind: 'teacher_choice', by: req.user._id, group_name: st.group_name || '', createdAt: { $gte: weekAgo } })) return res.status(429).json({ message: 'Bu guruhga bu hafta Ustoz tanlovi berilgan' });
  const now = new Date();
  const h = await Honor.create({ kind: 'teacher_choice', track: st.program === 'kids' ? 'kids' : 'main', period: D.tashkentNow().date, user: st._id, user_name: st.full_name, group_name: st.group_name || '', note, from: now, until: new Date(now.getTime() + 7 * 864e5), by: req.user._id, by_name: req.user.full_name });
  await emit({ type: 'honor', key: `honor:tc:${h._id}`, student: st, notify: ['parents', 'student'], title: `${st.full_name} — Ustoz tanlovi!`, body: `${req.user.full_name}: ${note}. Unvon bir hafta turadi.`, data: { kind: 'teacher_choice' } });
  res.status(201).json({ ok: true, id: String(h._id) });
});

/** Rahbar unvonni yashiradi (xato bo'lsa) */
const revoke = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ message: "ID noto'g'ri" });
  const r = await Honor.updateOne({ _id: req.params.id }, { $set: { revoked: true } });
  if (!r.matchedCount) return res.status(404).json({ message: 'Topilmadi' });
  res.status(200).json({ ok: true });
});

/** Ota-ona: farzandini unvon va lentada ko'rsatmaslik */
const shareSetting = wrap(async (req, res) => {
  const id = req.params.id;
  if (!isId(id) || !(req.user.children || []).map(String).includes(id)) return res.status(403).json({ message: "Ruxsat yo'q" });
  if (req.method === 'GET') { const u = await User.findById(id).select('share_off').lean(); return res.status(200).json({ share_off: !!(u && u.share_off) }); }
  const off = !!(req.body || {}).off;
  await User.updateOne({ _id: id, role: 'student' }, { $set: { share_off: off } });
  if (off) await Honor.updateMany({ user: id, until: { $gt: new Date() } }, { $set: { revoked: true } });
  res.status(200).json({ ok: true, share_off: off });
});

module.exports = { today, ofUser, teacherChoice, revoke, shareSetting };
