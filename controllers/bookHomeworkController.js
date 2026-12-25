/**
 * Kitob mashqlari — uy vazifasi.
 *  POST /api/bookhw            (ustoz/rahbar) { group, level, unit, day, ex_ids[], title, due }
 *  GET  /api/bookhw            o'quvchi: o'z guruhining vazifalari + natijasi; ustoz/rahbar: guruhlari + kim bajardi
 *  POST /api/bookhw/:id/submit (o'quvchi) { items:[{ex,title,total,correct}] } — bir marta (keyingilari natijani yaxshilasa yangilanadi)
 *  DELETE /api/bookhw/:id      (bergan ustoz yoki rahbar)
 */
const BookHomework = require('../models/BookHomework');
const BookScore = require('../models/BookScore');
const User = require('../models/User');
const D = require('../lib/dayStatus');
const P = require('../lib/pause');
const { emit } = require('../lib/events');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('bookhw xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const staff = (u) => u.role === 'admin' || u.role === 'teacher';
const canGroup = (u, g) => u.role === 'admin' || (u.teacher_groups || []).includes(g);
const fmt = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

const create = wrap(async (req, res) => {
  const b = req.body || {};
  const today = D.tashkentNow().date;
  if (!canGroup(req.user, String(b.group || ''))) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  if (!['A1', 'A2', 'B1', 'B2'].includes(b.level) || !(b.unit >= 1 && b.unit <= 20) || !(b.day >= 1 && b.day <= 10)) return res.status(400).json({ message: "Kitob kuni noto'g'ri" });
  const ex = (Array.isArray(b.ex_ids) ? b.ex_ids : []).map(String).filter((x) => /^[a-z_0-9]{1,20}$/.test(x)).slice(0, 30);
  if (!ex.length) return res.status(400).json({ message: 'Kamida bitta mashq tanlang' });
  const due = D.validDate(b.due) && b.due >= today && b.due <= D.addDays(today, 30) ? b.due : D.addDays(today, 2);
  const title = String(b.title || '').slice(0, 120);
  const hw = await BookHomework.create({ group: b.group, level: b.level, unit: b.unit, day: b.day, ex_ids: ex, title, due, by: req.user._id, by_name: req.user.full_name || '' });
  const studs = await User.find({ role: 'student', group_name: b.group, status: P.ACTIVE }).select('_id').lean();
  await emit({ type: 'homework', actor: req.user, group: b.group, to: studs.map((s) => s._id), title: `Kitobdan uy vazifasi: ${b.level} · Unit ${b.unit} · ${b.day}-kun`, body: `${ex.length} ta mashq. Muddat: ${fmt(due)}${title ? `. ${title}` : ''}`, data: { bookhw: String(hw._id) } });
  res.status(201).json({ ok: true, id: String(hw._id), to: studs.length });
});

const list = wrap(async (req, res) => {
  const u = req.user;
  if (u.role === 'student') {
    const off = P.ranges(u), rows = (await BookHomework.find({ group: u.group_name || '__' }).sort({ createdAt: -1 }).limit(30).lean()).filter((h) => !P.inRanges(off, h.due) || (h.done || []).some((x) => String(x.user) === String(u._id)));
    return res.status(200).json({ today: D.tashkentNow().date, homework: rows.map((h) => { const m = (h.done || []).find((x) => String(x.user) === String(u._id)); return { id: String(h._id), level: h.level, unit: h.unit, day: h.day, ex_ids: h.ex_ids, title: h.title, due: h.due, by: h.by_name, at: h.createdAt, result: m ? { correct: m.correct, total: m.total, pct: m.pct, at: m.at } : null }; }) });
  }
  if (!staff(u)) return res.status(403).json({ message: "Ruxsat yo'q" });
  const q = u.role === 'admin' ? {} : { group: { $in: u.teacher_groups || [] } };
  const rows = await BookHomework.find(q).sort({ createdAt: -1 }).limit(40).lean();
  const groups = [...new Set(rows.map((h) => h.group))];
  const studs = await User.find({ role: 'student', group_name: { $in: groups }, status: P.ACTIVE }).select('full_name group_name status pause freezes').lean();
  res.status(200).json({ homework: rows.map((h) => {
    const doneIds = new Set((h.done || []).map((x) => String(x.user)));
    const gs = studs.filter((s) => s.group_name === h.group && (doneIds.has(String(s._id)) || !P.inRanges(P.ranges(s), h.due))); // muddati muzlatilgan kunga tushgan bo'lsa talab qilinmaydi
    const pcts = (h.done || []).map((x) => x.pct);
    return { id: String(h._id), group: h.group, level: h.level, unit: h.unit, day: h.day, ex_count: h.ex_ids.length, title: h.title, due: h.due, by: h.by_name, at: h.createdAt,
      total: gs.length, done: doneIds.size, avg: pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
      results: (h.done || []).map((x) => ({ name: (gs.find((s) => String(s._id) === String(x.user)) || {}).full_name || '—', pct: x.pct, correct: x.correct, total: x.total })).sort((a, b) => b.pct - a.pct),
      missing: gs.filter((s) => !doneIds.has(String(s._id))).map((s) => s.full_name) };
  }) });
});

const submit = wrap(async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ message: "Faqat o'quvchi topshiradi" });
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Vazifa topilmadi' });
  const h = await BookHomework.findOne({ _id: req.params.id, group: req.user.group_name || '__' });
  if (!h) return res.status(404).json({ message: 'Vazifa topilmadi' });
  const allowed = new Set(h.ex_ids);
  const items = (Array.isArray(req.body && req.body.items) ? req.body.items : []).filter((x) => x && allowed.has(String(x.ex))).slice(0, 30)
    .map((x) => ({ ex: String(x.ex), title: String(x.title || '').slice(0, 80), total: Math.max(0, Math.min(60, Math.round(Number(x.total) || 0))), correct: Math.max(0, Math.round(Number(x.correct) || 0)) }))
    .filter((x) => x.total > 0).map((x) => ({ ...x, correct: Math.min(x.correct, x.total) }));
  if (!items.length) return res.status(400).json({ message: 'Natija bo\'sh' });
  const total = items.reduce((a, x) => a + x.total, 0), correct = items.reduce((a, x) => a + x.correct, 0), pct = Math.round((correct / total) * 100);
  const prev = (h.done || []).find((x) => String(x.user) === String(req.user._id));
  if (prev && prev.pct >= pct) return res.status(200).json({ ok: true, pct: prev.pct, kept: true });
  h.done = (h.done || []).filter((x) => String(x.user) !== String(req.user._id)).concat([{ user: req.user._id, at: new Date(), correct, total, pct }]);
  await h.save();
  const today = D.tashkentNow().date;
  await BookScore.updateOne({ user: req.user._id, level: h.level, unit: h.unit, day: h.day, src: 'home' }, { $set: { group_name: req.user.group_name, date: today, items, total, correct, pct, by: req.user._id } }, { upsert: true });
  const weak = items.filter((x) => x.correct / x.total < 0.6).map((x) => x.title).slice(0, 3);
  await emit({ type: 'book_score', key: `bookhw:${h._id}:${req.user._id}`, severity: pct < 50 ? 'warn' : 'info', actor: req.user, student: req.user, notify: ['parents', 'teachers'],
    title: `${req.user.full_name}: kitobdan uy vazifasi — ${correct}/${total} (${pct}%)`, body: `${h.level} · Unit ${h.unit} · ${h.day}-kun${h.due < today ? ' (muddatidan keyin)' : ''}${weak.length ? `. Qiyinchilik: ${weak.join(', ')}` : ''}`, data: { bookhw: String(h._id), pct } });
  res.status(200).json({ ok: true, pct, correct, total });
});

const remove = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Topilmadi' });
  const q = req.user.role === 'admin' ? { _id: req.params.id } : { _id: req.params.id, by: req.user._id };
  const r = await BookHomework.deleteOne(q);
  res.status(r.deletedCount ? 200 : 404).json({ ok: !!r.deletedCount });
});

module.exports = { create, list, submit, remove };
