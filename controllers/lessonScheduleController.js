/**
 * Dars jadvali va o'zgarishlar (hamma o'z guruhini ko'radi; ustoz o'z guruhini, rahbar hammasini boshqaradi).
 *  GET   /api/schedule                      -> guruhlar: haftalik kunlar, soat, keyingi 14 kun holati, o'zgarishlar
 *  POST  /api/schedule/change { group, kind:'cancel'|'move'|'extra'|'undo', date, to_date?, time?, reason? }
 *  PATCH /api/schedule/week   { group, lesson_days?, lesson_time? }   (rahbar)
 * Bekor qilingan kun davomat, xavf va hisobotlarda "dars kuni" hisoblanmaydi (off_dates).
 */
const Group = require('../models/Group');
const User = require('../models/User');
const D = require('../lib/dayStatus');
const { ACTIVE } = require('../lib/pause');
const { emit } = require('../lib/events');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('jadval xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const WD = ['', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];
const fmt = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

async function myGroupNames(u) {
  if (u.role === 'admin') return null; // hammasi
  if (u.role === 'teacher') return (u.teacher_groups || []).map(String);
  if (u.role === 'student') return u.group_name ? [u.group_name] : [];
  if (u.role === 'parent') return [...new Set((await User.find({ _id: { $in: u.children || [] } }).select('group_name').lean()).map((k) => k.group_name).filter(Boolean))];
  return [];
}
const canEdit = (u, name) => u.role === 'admin' || (u.role === 'teacher' && (u.teacher_groups || []).includes(name));

function view(g, today) {
  const days = D.cleanLessonDays(g.lesson_days) || D.DEFAULT_LESSON_DAYS;
  const times = g.extra_times instanceof Map ? Object.fromEntries(g.extra_times) : (g.extra_times || {});
  const next = [];
  for (let i = 0; i < 14; i++) {
    const d = D.addDays(today, i), regular = days.includes(D.weekdayOf(d));
    const ch = [...(g.changes || [])].reverse().find((c) => c.date === d || c.to_date === d);
    let state = null;
    if ((g.off_dates || []).includes(d)) state = ch && ch.kind === 'move' && ch.date === d ? 'moved' : 'cancelled';
    else if ((g.extra_dates || []).includes(d)) state = ch && ch.kind === 'move' && ch.to_date === d ? 'moved_here' : 'extra';
    else if (regular) state = 'lesson';
    if (state) next.push({ date: d, weekday: D.weekdayOf(d), state, time: times[d] || g.lesson_time || '', reason: ch ? ch.reason || '' : '', to_date: ch && ch.kind === 'move' ? (ch.date === d ? ch.to_date : ch.date) : null });
  }
  const changes = (g.changes || []).filter((c) => (c.to_date || c.date) >= D.addDays(today, -7)).slice(-20).reverse();
  return { id: String(g._id), name: g.name, lesson_days: days, lesson_time: g.lesson_time || '', lesson_minutes: g.lesson_minutes || 90, next, changes };
}

const list = wrap(async (req, res) => {
  await require('../lib/groups').listGroups();
  const names = await myGroupNames(req.user);
  const q = names === null ? {} : { name: { $in: names } };
  const groups = await Group.find(q).sort({ order: 1, name: 1 }).lean();
  const today = D.tashkentNow().date;
  res.status(200).json({ today, can_edit_week: req.user.role === 'admin', groups: groups.map((g) => ({ ...view(g, today), can_edit: canEdit(req.user, g.name) })) });
});

async function notify(g, actor, title, body) {
  const studs = await User.find({ role: 'student', group_name: g.name, status: ACTIVE }).select('_id').lean();
  const par = await User.find({ role: 'parent', children: { $in: studs.map((s) => s._id) } }).select('_id').lean();
  const tch = await User.find({ role: 'teacher', teacher_groups: g.name }).select('_id').lean();
  const to = [...studs, ...par, ...tch].map((u) => u._id).filter((id) => String(id) !== String(actor._id));
  await emit({ type: 'schedule', severity: 'warn', actor, group: g.name, to, title: String(title).slice(0, 140), body });
}

const change = wrap(async (req, res) => {
  const b = req.body || {};
  await require('../lib/groups').listGroups();
  const g = await Group.findOne({ name: String(b.group || '') });
  if (!g) return res.status(404).json({ message: 'Guruh topilmadi' });
  if (!canEdit(req.user, g.name)) return res.status(403).json({ message: "Bu guruh jadvalini o'zgartirishga ruxsat yo'q" });
  const today = D.tashkentNow().date, date = String(b.date || '');
  if (!D.validDate(date) || date < today || date > D.addDays(today, 60)) return res.status(400).json({ message: "Sana bugundan 60 kungacha bo'lsin" });
  const reason = String(b.reason || '').trim().slice(0, 140);
  const time = b.time && TIME.test(String(b.time)) ? String(b.time) : '';
  const off = new Set(g.off_dates || []), extra = new Set(g.extra_dates || []);
  if (!g.extra_times) g.extra_times = new Map();
  const isLesson = D.isLessonDay(g, date);
  let title = '', body = '';
  if (b.kind === 'cancel') {
    if (!isLesson) return res.status(400).json({ message: "Bu kuni dars yo'q" });
    if (extra.has(date)) extra.delete(date); else off.add(date);
    title = `${g.name}: ${fmt(date)} (${WD[D.weekdayOf(date)]}) kungi dars bekor qilindi`; body = reason ? `Sabab: ${reason}` : '';
  } else if (b.kind === 'move') {
    const to = String(b.to_date || '');
    if (!isLesson) return res.status(400).json({ message: "Bu kuni dars yo'q" });
    if (!D.validDate(to) || to < today || to > D.addDays(today, 60) || to === date) return res.status(400).json({ message: "Yangi sana noto'g'ri" });
    if (D.isLessonDay(g, to)) return res.status(400).json({ message: 'Bu kunda allaqachon dars bor' });
    if (extra.has(date)) extra.delete(date); else off.add(date);
    off.delete(to); if (!(D.cleanLessonDays(g.lesson_days) || D.DEFAULT_LESSON_DAYS).includes(D.weekdayOf(to))) extra.add(to);
    if (time) g.extra_times.set(to, time);
    title = `${g.name}: ${fmt(date)} kungi dars ${fmt(to)} (${WD[D.weekdayOf(to)]})${time ? ` soat ${time}` : ''} ga ko'chirildi`; body = reason ? `Sabab: ${reason}` : '';
  } else if (b.kind === 'extra') {
    if (isLesson) return res.status(400).json({ message: 'Bu kunda allaqachon dars bor' });
    off.delete(date); if (!(D.cleanLessonDays(g.lesson_days) || D.DEFAULT_LESSON_DAYS).includes(D.weekdayOf(date))) extra.add(date);
    if (time) g.extra_times.set(date, time);
    title = `${g.name}: ${fmt(date)} (${WD[D.weekdayOf(date)]}) qo'shimcha dars${time ? `, soat ${time}` : ''}`; body = reason || '';
  } else if (b.kind === 'undo') {
    const ch = [...(g.changes || [])].reverse().find((c) => c.date === date || c.to_date === date);
    if (!ch) return res.status(400).json({ message: "Bu kunda o'zgarish yo'q" });
    off.delete(ch.date); extra.delete(ch.date);
    if (ch.to_date) { extra.delete(ch.to_date); g.extra_times.delete(ch.to_date); }
    if (ch.kind === 'extra') g.extra_times.delete(ch.date);
    g.changes = (g.changes || []).filter((c) => c !== ch);
    g.off_dates = [...off].sort(); g.extra_dates = [...extra].sort();
    await g.save();
    await notify(g, req.user, `${g.name}: ${fmt(ch.date)} kungi jadval o'zgarishi bekor qilindi — dars odatdagidek`, '');
    return res.status(200).json({ ok: true });
  } else return res.status(400).json({ message: "Amal noto'g'ri" });
  g.off_dates = [...off].filter((d) => d >= D.addDays(today, -60)).sort();
  g.extra_dates = [...extra].filter((d) => d >= D.addDays(today, -60)).sort();
  g.changes = [...(g.changes || []), { date, kind: b.kind, to_date: b.kind === 'move' ? String(b.to_date) : '', time, reason, by_name: req.user.full_name || '', at: new Date() }].slice(-60);
  await g.save();
  await notify(g, req.user, title, body);
  res.status(200).json({ ok: true });
});

const week = wrap(async (req, res) => {
  const b = req.body || {};
  const g = await Group.findOne({ name: String(b.group || '') });
  if (!g) return res.status(404).json({ message: 'Guruh topilmadi' });
  if (b.lesson_days !== undefined) { const d = D.cleanLessonDays(b.lesson_days); if (!d) return res.status(400).json({ message: 'Kamida bitta dars kunini tanlang' }); g.lesson_days = d; }
  if (b.lesson_minutes !== undefined) { const n = Math.round(Number(b.lesson_minutes)); if (!(n >= 20 && n <= 240)) return res.status(400).json({ message: "Dars davomiyligi 20–240 daqiqa bo'lsin" }); g.lesson_minutes = n; }
  if (b.lesson_time !== undefined) { if (b.lesson_time && !TIME.test(String(b.lesson_time))) return res.status(400).json({ message: "Soat noto'g'ri (masalan 15:00)" }); g.lesson_time = String(b.lesson_time || ''); }
  await g.save();
  const days = (D.cleanLessonDays(g.lesson_days) || []).map((n) => WD[n]).join(', ');
  await notify(g, req.user, `${g.name}: dars jadvali yangilandi`, `${days}${g.lesson_time ? `, soat ${g.lesson_time}` : ''}`);
  res.status(200).json({ ok: true });
});

module.exports = { list, change, week };
