/**
 * Haftalik mock test (60 hafta).
 *  GET    /api/mocks                 rolga qarab: o'quvchi, ustoz, rahbar, ota-ona (?child=)
 *  POST   /api/mocks/sessions        (ustoz o'z guruhiga / rahbar) { group, week, at }
 *  DELETE /api/mocks/sessions/:id
 *  POST   /api/mocks/submit          (o'quvchi) { week, answers, writing }  — bir marta; qayta yuborish xavfsiz
 *  POST   /api/mocks/audio           (o'quvchi) { week, k, mime, b64 }      — ota-ona ruxsati bo'lsa, 7 kun saqlanadi
 *  GET    /api/mocks/results/:id     (o'quvchining o'zi, guruh ustozi, rahbar) batafsil
 *  GET    /api/mocks/audio/:user/:week/:k
 *  POST   /api/mocks/results/:id/grade (guruh ustozi / rahbar) { S:[4 ta 0..5], W?:[4 ta 0..5] }
 *  POST   /api/mocks/mic/:id         (ota-ona o'z farzandi; guruh ustozi; rahbar) { ok }
 */
const { MockSession, MockResult, MockAudio } = require('../models/Mock');
const User = require('../models/User');
const CourseState = require('../models/CourseState');
const M = require('../lib/mockCheck');
const MW = require('../lib/mockWriting');
const MS = require('../lib/mockSpeaking');
const { emit } = require('../lib/events');
const { groupNames } = require('../lib/groups');
const O = require('../lib/org');
const { ACTIVE: ON } = require('../lib/pause'); // muzlatilgan va arxivdagilar kirmaydi

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('mock xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const canGroup = (u, g) => u.role === 'admin' || (u.role === 'teacher' && !!g && (u.teacher_groups || []).includes(g));
const weekNo = (v) => { const n = Math.round(Number(v)); return n >= 1 && n <= 60 ? n : null; };
const two = (n) => String(n).padStart(2, '0');
const when = (d) => { const t = new Date(new Date(d).getTime() + 5 * 3600e3); return `${two(t.getUTCDate())}.${two(t.getUTCMonth() + 1)} soat ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}`; };
const brief = (r) => ({ id: String(r._id), week: r.week, level: r.level, at: r.createdAt, s: r.s, zaif: r.zaif, ok: r.status === 'done', avg: r.avg, auto: !!(r.marks && r.marks.auto) });
// Ustoz va rahbar uchun: Speaking baholanmagan ish hali "tekshirilmagan" hisoblanadi
const forStaff = (r) => { const b = brief(r); return { ...b, ok: b.ok && !!b.s && b.s.S != null }; };
const ACTIVE = { role: 'student', status: ON, program: { $ne: 'kids' } };

/** O'quvchi uchun navbatdagi mock: guruhga belgilangan va hali topshirilmagani; guruhsiz o'quvchiga — tugatgan haftasi */
async function nextFor(u, done) {
  if (u.group_name) {
    const rows = await MockSession.find({ group: u.group_name, week: { $nin: [...done] }, at: { $gte: new Date(Date.now() - 21 * 864e5) } }).sort({ at: 1 }).limit(5).lean();
    const now = Date.now(), r = rows.filter((x) => M.data(x.week)); const open = r.filter((x) => new Date(x.at) <= now).pop();
    const s = open || r[0]; return s ? { week: s.week, level: M.levelOf(s.week), at: s.at, open: new Date(s.at).getTime() <= now } : null;
  }
  const c = await CourseState.findOne({ user: u._id }).select('state.u').lean(), w = Math.floor((Number(c && c.state && c.state.u) || 0) / 6);
  for (let i = w; i >= 1 && i > w - 3; i--) if (!done.has(i) && M.data(i)) return { week: i, level: M.levelOf(i), at: new Date(), open: true, self: true };
  return null;
}
async function studentView(u) {
  const rows = await MockResult.find({ user: u._id }).select('-answers -writing -speaking').sort({ week: 1 }).lean();
  return { me: { id: String(u._id), name: u.full_name, mic: u.mic_ok === true, ...(O.orgOf(u) === 'solo' ? { solo: true } : {}) }, results: rows.map(brief), assign: await nextFor(u, new Set(rows.map((r) => r.week))) };
}
const pct = (list, f) => (list.length ? Math.round(list.reduce((n, x) => n + f(x), 0) / list.length) : null);

const list = wrap(async (req, res) => {
  const u = req.user;
  if (u.role === 'student') return res.status(200).json({ role: 'student', ...(await studentView(await User.findById(u._id).lean())) });
  if (u.role === 'parent') {
    const main = req.query.child ? null : await User.findOne({ _id: { $in: u.children || [] }, program: { $ne: 'kids' } }).select('_id').lean();
    const id = String(req.query.child || (main && main._id) || (u.children || [])[0] || '');
    if (!(u.children || []).map(String).includes(id)) return res.status(403).json({ message: 'Faqat o\'z farzandingiz natijasini ko\'rasiz' });
    const c = await User.findById(id).lean(); if (!c) return res.status(404).json({ message: 'Topilmadi' });
    const kids = await User.find({ _id: { $in: u.children }, program: { $ne: 'kids' } }).select('full_name').lean();
    return res.status(200).json({ role: 'parent', ...(await studentView(c)), kids: kids.map((k) => ({ id: String(k._id), n: k.full_name })) });
  }
  if (u.role !== 'teacher' && u.role !== 'admin') return res.status(403).json({ message: "Ruxsat yo'q" });
  const groups = u.role === 'admin' ? await groupNames() : u.teacher_groups || [];
  const [studs, sessions] = await Promise.all([
    User.find({ ...ACTIVE, group_name: { $in: groups } }).select('full_name group_name mic_ok').sort({ full_name: 1 }).lean(),
    MockSession.find({ group: { $in: groups } }).sort({ at: -1 }).limit(200).lean(),
  ]);
  const rs = await MockResult.find({ user: { $in: studs.map((s) => s._id) } }).select('-answers -writing -speaking').lean();
  const by = new Map(studs.map((s) => [String(s._id), s]));
  const out = { role: u.role === 'admin' ? 'ceo' : 'teacher', groups, students: studs.map((s) => ({ id: String(s._id), n: s.full_name, g: s.group_name, mic: s.mic_ok === true })),
    sessions: sessions.map((s) => ({ id: String(s._id), g: s.group, week: s.week, at: s.at, auto: s.auto })), results: rs.map((r) => ({ ...forStaff(r), uid: String(r.user), g: (by.get(String(r.user)) || {}).group_name })) };
  if (u.role === 'admin') {
    const tch = await User.find({ role: 'teacher' }).select('full_name teacher_groups').lean();
    const okR = out.results.filter((r) => r.avg != null), weeks = [...new Set(okR.map((r) => r.week))].sort((a, b) => a - b).slice(-8);
    out.summary = groups.map((g) => { const last = out.sessions.find((s) => s.g === g), all = out.students.filter((s) => s.g === g).length, r = last ? out.results.filter((x) => x.g === g && x.week === last.week) : [];
      return { g, t: (tch.find((t) => (t.teacher_groups || []).includes(g)) || {}).full_name || '', week: last ? last.week : null, at: last ? last.at : null, all, done: r.length, wait: r.filter((x) => !x.ok).length, avg: pct(r.filter((x) => x.avg != null), (x) => x.avg) }; }).filter((x) => x.all);
    out.trend = weeks.map((w) => ({ week: w, avg: pct(okR.filter((r) => r.week === w), (r) => r.avg) }));
    const rec = okR.filter((r) => weeks.slice(-4).includes(r.week)); out.skill = rec.length ? Object.fromEntries(['L', 'R', 'G', 'W', 'S'].map((k) => [k, pct(rec.filter((r) => r.s[k] != null), (r) => r.s[k]) || 0])) : null;
  }
  res.status(200).json(out);
});

const announce = async (s, actor) => {
  const studs = await User.find({ ...ACTIVE, group_name: s.group }).select('_id').lean();
  const par = await User.find({ role: 'parent', children: { $in: studs.map((x) => x._id) } }).select('_id').lean();
  const exam = s.week % 15 === 0, name = exam ? `${M.levelOf(s.week)} daraja imtihoni` : `${s.week}-hafta mock testi`;
  await emit({ type: 'mock', key: `mock:${s.group}:${s.week}`, severity: 'warn', actor, group: s.group, to: [...studs, ...par].map((x) => x._id), title: `${name}: ${when(s.at)}`, body: "Listening, Reading, grammatika va lug'at, Writing, Speaking. Quloqchin tayyorlang, tinch joyda ishlang.", data: { week: s.week } });
};
const setSession = wrap(async (req, res) => {
  const b = req.body || {}, week = weekNo(b.week), at = new Date(b.at), g = String(b.group || '');
  if (!canGroup(req.user, g)) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  if (!week || !M.data(week)) return res.status(400).json({ message: 'Bu hafta mocki hali tayyor emas' });
  const t = at.getTime(); if (!Number.isFinite(t) || t < Date.now() - 864e5 || t > Date.now() + 60 * 864e5) return res.status(400).json({ message: "Kun va soatni to'g'ri tanlang" });
  const s = await MockSession.findOneAndUpdate({ group: g, week }, { $set: { at, by: req.user._id, by_name: req.user.full_name, auto: false } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
  await announce(s, req.user);
  res.status(201).json({ ok: true, id: String(s._id) });
});
const delSession = wrap(async (req, res) => {
  const s = isId(req.params.id) && (await MockSession.findById(req.params.id));
  if (!s || !canGroup(req.user, s.group)) return res.status(404).json({ message: 'Topilmadi' });
  if (await MockResult.exists({ group: s.group, week: s.week })) return res.status(409).json({ message: "O'quvchilar topshirgan mockni bekor qilib bo'lmaydi" });
  await s.deleteOne(); res.status(200).json({ ok: true });
});

const submit = wrap(async (req, res) => {
  const u = req.user, week = weekNo((req.body || {}).week), m = week && M.data(week);
  if (u.role !== 'student') return res.status(403).json({ message: "Ruxsat yo'q" });
  if (!m) return res.status(400).json({ message: 'Mock topilmadi' });
  let r = await MockResult.findOne({ user: u._id, week }).lean();
  if (!r) {
    const me = await User.findById(u._id).lean(), done = new Set((await MockResult.find({ user: u._id }).select('week').lean()).map((x) => x.week));
    const ses = me.group_name ? await MockSession.findOne({ group: me.group_name, week, at: { $lte: new Date(Date.now() + 10 * 60000) } }).lean() : (await nextFor(me, done));
    if (!ses || (!me.group_name && ses.week !== week)) return res.status(409).json({ message: 'Bu mock hali ochilmagan' });
    const answers = M.cleanAnswers(m, req.body.answers), { s, zaif } = M.score(m, answers), writing = String(req.body.writing || '').slice(0, 6000);
    // Writing serverning o'zida baholanadi, natija darrov chiqadi. Speakingni keyin ustoz baholaydi.
    // v>=2: yangi ilova. Eski versiya (v yo'q) uchun oldingi tartib saqlanadi: Writing'ni ham ustoz baholaydi.
    const alone = O.one() === 'solo', auto = Number((req.body || {}).v) >= 2;
    const wm = auto ? MW.grade(writing, m.sec.find((x) => x.k === 'W') || {}) : null;
    if (auto) s.W = wm.reduce((a, x) => a + x, 0) * 5;
    const tayyor = auto || alone;
    try { r = (await MockResult.create({ user: u._id, week, level: m.level, group: me.group_name || null, answers, writing, s, zaif, marks: auto ? { W: wm, auto: true } : undefined, status: tayyor ? 'done' : 'sent', avg: tayyor ? M.avg(s) : 0, graded_at: tayyor ? new Date() : undefined })).toObject(); }
    catch (e) { if (e.code !== 11000) throw e; r = await MockResult.findOne({ user: u._id, week }).lean(); return res.status(200).json({ result: brief(r) }); }
    if (tayyor) await emit({ type: 'mock_done', key: `mock_done:${u._id}:${week}`, actor: u, student: { _id: u._id, full_name: u.full_name, group_name: me.group_name }, notify: ['student', 'parents'], title: `${u.full_name}: ${week}-hafta mock — ${r.avg}%`, body: `Listening ${s.L}%, Reading ${s.R}%, grammatika va lug'at ${s.G}%, ${auto ? `Writing ${s.W}%.` : ''}${zaif.length ? ` Takrorlash kerak: ${zaif.join(', ')}.` : ''}`, data: { week } });
    if (!alone) await emit({ type: 'mock_sent', key: `mock_sent:${u._id}:${week}`, actor: u, student: { _id: u._id, full_name: u.full_name, group_name: me.group_name }, notify: ['teachers'], title: `${u.full_name}: ${week}-hafta mockini topshirdi`, body: auto ? ((req.body || {}).stt ? 'Speaking avtomatik tekshiriladi, bahoni o\'zgartirishingiz mumkin.' : 'Speaking baholashingizni kutmoqda.') : 'Writing va Speaking tekshiruvingizni kutmoqda.', data: { week } });
  }
  res.status(200).json({ result: brief(r) });
});

const MIME = /^audio\/(webm|ogg|mp4|mpeg|aac|wav)/i, MAX = 900 * 1024;
const putAudio = wrap(async (req, res) => {
  const b = req.body || {}, week = weekNo(b.week), m = week && M.data(week);
  if (req.user.role !== 'student') return res.status(403).json({ message: "Ruxsat yo'q" });
  if (!m || !M.speakKeys(m).includes(b.k) || !MIME.test(String(b.mime || ''))) return res.status(400).json({ message: "Yozuv noto'g'ri" });
  if (!(await User.exists({ _id: req.user._id, mic_ok: true }))) return res.status(403).json({ message: 'Ota-ona ovoz yozishga ruxsat bermagan' });
  const old = await MockResult.findOne({ user: req.user._id, week }).select('graded_by').lean(); if (old && old.graded_by) return res.status(409).json({ message: 'Natija tasdiqlangan' });
  const data = Buffer.from(String(b.b64 || ''), 'base64'); if (data.length < 200 || data.length > MAX) return res.status(400).json({ message: "Yozuv hajmi noto'g'ri" });
  await MockAudio.updateOne({ user: req.user._id, week, k: b.k }, { $set: { data, mime: String(b.mime).split(';')[0], createdAt: new Date() } }, { upsert: true });
  res.status(200).json({ ok: true });
});
async function reach(req, r) { // natijani kim batafsil ko'ra oladi
  if (!r) return false; const u = req.user;
  if (u.role === 'student') return String(r.user) === String(u._id);
  if (u.role === 'admin') return true;
  if (u.role !== 'teacher') return false;
  const s = await User.findById(r.user).select('group_name').lean(); return !!s && canGroup(u, s.group_name);
}
const one = wrap(async (req, res) => {
  const r = isId(req.params.id) && (await MockResult.findById(req.params.id).lean());
  if (!(await reach(req, r))) return res.status(404).json({ message: 'Topilmadi' });
  const [s, au] = await Promise.all([User.findById(r.user).select('full_name mic_ok').lean(), MockAudio.find({ user: r.user, week: r.week }).select('k').lean()]);
  res.status(200).json({ result: { ...brief(r), uid: String(r.user), name: s ? s.full_name : '', mic: !!(s && s.mic_ok), a: r.answers, w: r.writing, marks: r.marks, sp: r.speaking || [], audio: au.map((x) => x.k) } });
});
const getAudio = wrap(async (req, res) => {
  const { user, k } = req.params, week = weekNo(req.params.week);
  if (!isId(user) || !week || !(await reach(req, { user }))) return res.status(404).json({ message: 'Topilmadi' });
  const a = await MockAudio.findOne({ user, week, k: String(k).slice(0, 8) }).lean(); if (!a) return res.status(404).json({ message: "Yozuv o'chgan (7 kun saqlanadi)" });
  const buf = Buffer.isBuffer(a.data) ? a.data : Buffer.from(a.data.buffer || a.data);
  res.setHeader('Cache-Control', 'private, no-store'); res.status(200).json({ mime: a.mime, b64: buf.toString('base64') });
});
const marks4 = (v) => (Array.isArray(v) && v.length === 4 && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 5) ? v : null);
/** POST /api/mocks/speaking (o'quvchi) { week, items:[{k,text,conf}] } — telefonda matnga aylantirilgan javoblar */
const speaking = wrap(async (req, res) => {
  const u = req.user, b = req.body || {}, week = Number(b.week), m = M.data(week);
  const r = m && await MockResult.findOne({ user: u._id, week });
  if (!r) return res.status(404).json({ message: 'Natija topilmadi' });
  // Bir marta, faqat yangi ilovadan topshirilgan va hali baholanmagan ish uchun
  if (!(r.marks && r.marks.auto) || r.s.S != null || r.graded_by || Date.now() - new Date(r.at || r.createdAt || Date.now()).getTime() > 3 * 86400000) return res.status(200).json({ result: brief(r.toObject()) });
  const sec = m.sec.find((x) => x.k === 'S'), items = MS.clean(b.items, sec), ms = MS.grade(items, sec);
  if (!ms) return res.status(200).json({ result: brief(r.toObject()) }); // eshitilmadi: ustoz baholaydi
  r.speaking = items; r.marks = { ...r.marks, S: ms, sauto: true }; r.s = { ...r.s, S: ms.reduce((a, x) => a + x, 0) * 5 }; r.avg = M.avg(r.s);
  r.markModified('marks'); r.markModified('s'); await r.save();
  const me = req.user;
  await emit({ type: 'mock_done', key: `mock_done:${u._id}:${week}:a`, actor: u, student: { _id: u._id, full_name: u.full_name, group_name: r.group }, notify: ['student', 'parents'], title: `${me.full_name}: ${week}-hafta mock — ${r.avg}%`, body: `Speaking ${r.s.S}% qo'shildi.`, data: { week } });
  res.status(200).json({ result: brief(r.toObject()) });
});

const grade = wrap(async (req, res) => {
  const r = isId(req.params.id) && (await MockResult.findById(req.params.id));
  if (!r || req.user.role === 'student' || !(await reach(req, r))) return res.status(404).json({ message: 'Topilmadi' });
  // Writing bahosi yuborilmasa, avtomatik qo'yilgani qoladi
  const W = marks4((req.body || {}).W === undefined ? r.marks && r.marks.W : req.body.W), S = marks4((req.body || {}).S); if (!W || !S) return res.status(400).json({ message: 'Hamma mezonga 0 dan 5 gacha baho qo\'ying' });
  const sum = (a) => a.reduce((x, y) => x + y, 0) * 5;
  r.s = { L: r.s.L, R: r.s.R, G: r.s.G, W: sum(W), S: sum(S) }; r.marks = { W, S }; r.status = 'done'; r.avg = M.avg(r.s); r.graded_by = req.user._id; r.graded_at = new Date(); await r.save();
  const st = await User.findById(r.user).select('_id full_name group_name').lean(), nm = r.week % 15 === 0 ? `${r.level} daraja imtihoni` : `${r.week}-hafta mock`;
  await emit({ type: 'mock_done', key: `mock_done:${r.user}:${r.week}:s`, actor: req.user, student: st, notify: ['student', 'parents'], title: `${st.full_name}: ${nm} — ${r.avg}%`, body: `Listening ${r.s.L}%, Reading ${r.s.R}%, grammatika va lug'at ${r.s.G}%, Writing ${r.s.W}%, Speaking ${r.s.S}%.${r.zaif.length ? ` Takrorlash kerak: ${r.zaif.join(', ')}.` : ''}`, data: { week: r.week } });
  res.status(200).json({ result: brief(r.toObject()) });
});
const mic = wrap(async (req, res) => {
  const id = req.params.id, u = req.user; if (!isId(id)) return res.status(404).json({ message: 'Topilmadi' });
  const s = await User.findOne({ _id: id, role: 'student' }).select('group_name').lean();
  const ok = s && (u.role === 'admin' || (u.role === 'parent' && (u.children || []).map(String).includes(id)) || canGroup(u, s.group_name)); if (!ok) return res.status(403).json({ message: "Ruxsat yo'q" });
  const v = req.body && req.body.ok === true; await User.updateOne({ _id: id }, { $set: { mic_ok: v } }); if (!v) await MockAudio.deleteMany({ user: id });
  res.status(200).json({ mic: v });
});

/** Har 30 daqiqada: haftani tugatgan guruhga mock belgilanmagan bo'lsa ustozga eslatma, 2 kundan keyin mock o'zi ochiladi */
async function mockTick(now = new Date()) {
  const studs = await User.find({ ...ACTIVE, group_name: { $nin: [null, ''] } }).select('group_name').lean(); if (!studs.length) return 0;
  const cs = await CourseState.find({ user: { $in: studs.map((s) => s._id) } }).select('user state.u').lean(), day = new Map(cs.map((c) => [String(c.user), Number(c.state && c.state.u) || 0]));
  const by = new Map(); for (const s of studs) { const a = by.get(s.group_name) || []; a.push(Math.floor((day.get(String(s._id)) || 0) / 6)); by.set(s.group_name, a); }
  let n = 0; const Event = require('../models/Event');
  for (const [g, a] of by) {
    a.sort((x, y) => x - y); const w = a[Math.floor((a.length - 1) / 2)]; // guruhning yarmi tugatgan hafta
    if (w < 1 || w > 60 || !M.data(w) || (await MockSession.exists({ group: g, week: w }))) continue;
    const key = `mock_rem:${g}:${w}`, e = await Event.findOne({ key }).select('createdAt').lean();
    if (!e) { const t = await User.find({ role: 'teacher', teacher_groups: g }).select('_id').lean(); await emit({ type: 'mock_rem', key, severity: 'warn', group: g, to: t.map((x) => x._id), title: `${g}: ${w}-hafta tugadi, mock kunini belgilang`, body: '2 kun ichida belgilamasangiz, mock o\'zi ochiladi.', data: { week: w } }); n++; }
    else if (now - new Date(e.createdAt) >= 2 * 864e5) { try { const s = await MockSession.create({ group: g, week: w, at: now, auto: true }); await announce(s, null); n++; } catch (x) { if (x.code !== 11000) throw x; } }
  }
  return n;
}
module.exports = { list, setSession, delSession, submit, putAudio, getAudio, one, grade, speaking, mic, mockTick };
