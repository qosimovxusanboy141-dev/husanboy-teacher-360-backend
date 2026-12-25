/**
 * O'rinbosar ustoz.
 *  GET    /api/subs            rahbar/administrator: joriy va kelgusi; ustoz: o'zinikilar
 *  POST   /api/subs            { group, from, to, teacher_id, reason }   (rahbar, administrator)
 *  DELETE /api/subs/:id                                                  bekor qilish
 * O'rinbosar shu kunlari guruhga to'liq ustoz sifatida kiradi (protect ichida vaqtincha qo'shiladi).
 */
const Substitution = require('../models/Substitution');
const User = require('../models/User');
const D = require('../lib/dayStatus');
const { ACTIVE } = require('../lib/pause');
const G = require('../lib/groups');
const { emit } = require('../lib/events');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('subs xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const fmt = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));

/** Bugun (yoki berilgan kuni) shu ustoz o'rinbosar bo'lgan guruhlar */
async function activeGroupsFor(teacherId, date = D.tashkentNow().date) {
  const rows = await Substitution.find({ teacher: teacherId, from: { $lte: date }, to: { $gte: date }, cancelled: { $ne: true } }).select('group').lean();
  return rows.map((r) => r.group);
}

const list = wrap(async (req, res) => {
  const today = D.tashkentNow().date;
  const q = req.user.role === 'teacher' ? { teacher: req.user._id } : {};
  const rows = await Substitution.find({ ...q, to: { $gte: D.addDays(today, -14) }, cancelled: { $ne: true } }).sort({ from: 1 }).lean();
  res.status(200).json({ today, subs: rows.map((r) => ({ id: String(r._id), group: r.group, from: r.from, to: r.to, teacher: r.teacher_name, regular: r.regular_name, reason: r.reason, by: r.by_name, active: r.from <= today && r.to >= today })) });
});

const create = wrap(async (req, res) => {
  const b = req.body || {};
  const today = D.tashkentNow().date;
  if (!(await G.isValidGroup(String(b.group || '')))) return res.status(400).json({ message: 'Guruh topilmadi' });
  if (!D.validDate(b.from) || !D.validDate(b.to) || b.from < today || b.to < b.from || b.to > D.addDays(today, 60)) return res.status(400).json({ message: "Sanalar bugundan 60 kungacha, «gacha» «dan»dan keyin bo'lsin" });
  if (!isId(b.teacher_id)) return res.status(400).json({ message: "O'rinbosar ustozni tanlang" });
  const t = await User.findOne({ _id: b.teacher_id, role: 'teacher', status: { $ne: 'blocked' } }).select('full_name teacher_groups').lean();
  if (!t) return res.status(404).json({ message: 'Ustoz topilmadi' });
  if ((t.teacher_groups || []).includes(b.group)) return res.status(400).json({ message: "Bu ustoz shu guruhning o'z ustozi" });
  const clash = await Substitution.findOne({ group: b.group, cancelled: { $ne: true }, from: { $lte: b.to }, to: { $gte: b.from } }).lean();
  if (clash) return res.status(409).json({ message: `Bu kunlarga allaqachon o'rinbosar bor: ${clash.teacher_name} (${fmt(clash.from)}–${fmt(clash.to)})` });
  const regular = await User.find({ role: 'teacher', teacher_groups: b.group }).select('_id full_name').lean();
  const s = await Substitution.create({ group: b.group, from: b.from, to: b.to, teacher: t._id, teacher_name: t.full_name, regular_name: regular.map((x) => x.full_name).join(', '), reason: String(b.reason || '').trim().slice(0, 140), by: req.user._id, by_name: req.user.full_name || '' });
  const when = b.from === b.to ? `${fmt(b.from)} kuni` : `${fmt(b.from)}–${fmt(b.to)} kunlari`;
  const studs = await User.find({ role: 'student', group_name: b.group, status: ACTIVE }).select('_id').lean();
  const par = await User.find({ role: 'parent', children: { $in: studs.map((x) => x._id) } }).select('_id').lean();
  await emit({ type: 'substitute', severity: 'warn', actor: req.user, group: b.group, to: [...studs, ...par].map((x) => x._id), title: `${b.group}: ${when} darsni ${t.full_name} ustoz o'tadi`, body: s.reason ? `Sabab: ${s.reason}` : '' });
  await emit({ type: 'substitute', severity: 'warn', actor: req.user, group: b.group, to: [t._id, ...regular.map((x) => x._id)], title: `O'rinbosar: ${b.group}, ${when}`, body: `${t.full_name} ${regular.length ? `(${s.regular_name} o'rniga)` : ''}. Jurnal va doska shu kunlari ochiq.` });
  res.status(201).json({ ok: true, id: String(s._id) });
});

const cancel = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Topilmadi' });
  const s = await Substitution.findOneAndUpdate({ _id: req.params.id, cancelled: { $ne: true } }, { $set: { cancelled: true } }, { new: true }).lean();
  if (!s) return res.status(404).json({ message: 'Topilmadi' });
  await emit({ type: 'substitute', actor: req.user, group: s.group, to: [s.teacher], title: `O'rinbosarlik bekor qilindi: ${s.group}`, body: `${fmt(s.from)}–${fmt(s.to)}` });
  res.status(200).json({ ok: true });
});

module.exports = { list, create, cancel, activeGroupsFor };
