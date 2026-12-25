/**
 * Ustoz va ota-ona.
 *  Rahbar (admin):  POST /api/staff/teachers {full_name, phone, password, groups[]} · GET /api/staff/teachers · PATCH /api/staff/teachers/:id {groups[]}
 *  Ustoz/rahbar:    GET /api/staff/students (ustoz — faqat o'z guruhlari) · POST /api/staff/students/:id/set-day {day}
 *                   POST /api/staff/students/:id/parent-code -> {code}
 *  Ota-ona:         POST /api/auth/parent-register {phone, code, password, full_name?} · POST /api/parent/link {code}
 *                   GET /api/parent/children
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const O = require('../lib/org');
const ParentCode = require('../models/ParentCode');
const CourseState = require('../models/CourseState');
const DayScore = require('../models/DayScore');
const Attendance = require('../models/Attendance');
const { canManageStudent } = require('../middleware/auth');
const { findStudent, applyCourseDay } = require('./adminController');
const { TOTAL_DAYS } = require('../lib/course450');
const { subscriptionInfo } = require('../lib/subscription');
const G = require('../lib/groups');
const P = require('../lib/pause');
const D = require('../lib/dayStatus');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('staff xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const TZ = 5 * 3600000;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const token = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '30d' });

/** O'quvchi xulosasi (to'lov summasisiz) */
async function summaries(students) {
  const ids = students.map((s) => s._id);
  const since = new Date(Date.now() + TZ - 30 * 864e5).toISOString().slice(0, 10);
  const [scores, states, att, voc] = await Promise.all([
    DayScore.find({ user: { $in: ids }, date: today() }).select('user score').lean(),
    CourseState.find({ user: { $in: ids } }).select('user last_study_date state.st').lean(),
    Attendance.find({ user: { $in: ids }, date: { $gte: since } }).select('user date status').lean(),
    require('../models/VocabScore').find({ user: { $in: ids }, date: { $gte: since } }).select('user date pct words').lean(),
  ]);
  const vToday = new Map(), v30 = new Map();
  for (const v of voc) { const k = String(v.user); if (v.date === today()) vToday.set(k, Math.max(vToday.get(k) ?? 0, v.pct)); const o = v30.get(k) || { n: 0, sum: 0 }; o.n++; o.sum += v.pct; v30.set(k, o); }
  const sc = new Map(scores.map((x) => [String(x.user), x.score]));
  const last = new Map(states.map((x) => [String(x.user), D.iso(x.last_study_date)]));
  // Ketma-ket kunlar: kurs holatidagi seriya (bugun yoki kecha o'qigan bo'lsa davom etadi; muzlatilgan kunlar uzmaydi)
  const kid = new Map(students.map((s) => [String(s._id), s]));
  const streak = new Map(states.map((x) => [String(x.user), P.streakOf(x.state && x.state.st, kid.get(String(x.user)))]));
  const attBy = new Map();
  for (const a of att) {
    const k = String(a.user); const o = attBy.get(k) || { present: 0, total: 0, today: null, month: { present: 0, late: 0, absent: 0, excused: 0 } };
    if (a.date.slice(0, 7) === today().slice(0, 7)) o.month[a.status]++;
    if (a.date === today()) o.today = a.status;
    if (a.status !== 'excused') { o.total++; if (a.status === 'present' || a.status === 'late') o.present++; }
    attBy.set(k, o);
  }
  return students.map((s) => ({
    id: s._id, uid: s.uid || null, full_name: s.full_name, group_name: s.group_name, level: s.level, program: s.program === 'kids' ? 'kids' : 'main',
    course_day: s.course_day || s.current_day || 1, days_done: s.course_days_done || 0, points: s.course_points || 0,
    today_score: sc.has(String(s._id)) ? sc.get(String(s._id)) : null,
    today_vocab: vToday.has(String(s._id)) ? vToday.get(String(s._id)) : null,
    vocab_avg30: v30.has(String(s._id)) ? Math.round(v30.get(String(s._id)).sum / v30.get(String(s._id)).n) : null, last_study_date: last.get(String(s._id)) || '',
    app_open: subscriptionInfo(s).state !== 'blocked', pause: P.view(s),
    streak: streak.get(String(s._id)) || 0,
    attendance: attBy.get(String(s._id)) || { present: 0, total: 0, today: null, month: { present: 0, late: 0, absent: 0, excused: 0 } },
  }));
}

/* ---------- rahbar: ustozlar ---------- */
const createTeacher = wrap(async (req, res) => {
  const b = req.body || {};
  const full_name = String(b.full_name || '').trim(), password = String(b.password || '');
  const phone = b.phone ? User.normPhone(b.phone) : null;
  if (!full_name || password.length < 6) return res.status(400).json({ message: 'Ism va kamida 6 belgili parol kerak' });
  if (b.phone && !phone) return res.status(400).json({ message: "Telefon raqam noto'g'ri" });
  const groups = Array.isArray(b.groups) ? b.groups.map(String) : [];
  for (const g of groups) if (!(await G.isValidGroup(g))) return res.status(400).json({ message: `Guruh topilmadi: ${g}` });
  if (phone && (await User.exists({ phone }))) return res.status(409).json({ message: 'Bu telefon band' });
  const u = await User.create({ full_name, password_hash: await bcrypt.hash(password, 10), role: 'teacher', teacher_groups: groups, ...(phone ? { phone } : {}) });
  res.status(201).json({ teacher: { id: u._id, full_name: u.full_name, phone: u.phone || null, groups } });
});
const listTeachers = wrap(async (req, res) => {
  const t = await User.find({ role: 'teacher' }).select('full_name phone teacher_groups').sort({ full_name: 1 }).lean();
  res.status(200).json({ teachers: t.map((x) => ({ id: x._id, full_name: x.full_name, phone: x.phone || null, groups: x.teacher_groups || [] })) });
});
const updateTeacher = wrap(async (req, res) => {
  const t = await User.findOne({ _id: req.params.id, role: 'teacher' });
  if (!t) return res.status(404).json({ message: 'Ustoz topilmadi' });
  if (!Array.isArray(req.body?.groups)) return res.status(400).json({ message: 'groups kerak' });
  const groups = req.body.groups.map(String);
  for (const g of groups) if (!(await G.isValidGroup(g))) return res.status(400).json({ message: `Guruh topilmadi: ${g}` });
  t.teacher_groups = groups; await t.save();
  res.status(200).json({ teacher: { id: t._id, full_name: t.full_name, groups } });
});

/* ---------- ustoz/rahbar: o'quvchilar ---------- */
const myStudents = wrap(async (req, res) => {
  const filter = { role: 'student', status: { $ne: 'archived' } };
  if (req.user.role === 'teacher') filter.group_name = { $in: req.user.teacher_groups || [] };
  if (req.query.group) filter.group_name = req.user.role === 'teacher' && !(req.user.teacher_groups || []).includes(String(req.query.group)) ? '__yoq__' : String(req.query.group);
  const students = await User.find(filter).sort({ group_name: 1, full_name: 1 }).lean();
  // Muzlatilganlar alohida ro'yxatda: "bugun qilmadi" sonlariga kirmaydi (eski ilovada ham)
  const all = await summaries(students), off = (s) => !!s.pause && s.pause.kind === 'frozen';
  res.status(200).json({ groups: req.user.role === 'teacher' ? req.user.teacher_groups || [] : await G.groupNames(), students: all.filter((s) => !off(s)), frozen: all.filter(off) });
});
const staffSetDay = wrap(async (req, res) => {
  const s = await findStudent(req.params.id);
  if (!s || s.role !== 'student') return res.status(404).json({ message: "O'quvchi topilmadi" });
  if (!canManageStudent(req.user, s)) return res.status(403).json({ message: "Bu o'quvchi sizning guruhingizda emas" });
  const day = Number(req.body?.day);
  if (!Number.isInteger(day) || day < 1 || day > TOTAL_DAYS) return res.status(400).json({ message: `Kun 1 dan ${TOTAL_DAYS} gacha bo'lishi kerak` });
  await User.updateOne({ _id: s._id }, { $set: await applyCourseDay(s, day) });
  res.status(200).json({ ok: true, day });
});
const parentCode = wrap(async (req, res) => {
  const s = await findStudent(req.params.id);
  if (!s || s.role !== 'student') return res.status(404).json({ message: "O'quvchi topilmadi" });
  if (!canManageStudent(req.user, s)) return res.status(403).json({ message: "Bu o'quvchi sizning guruhingizda emas" });
  let code;
  for (let i = 0; i < 5; i++) {
    code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    try { await ParentCode.create({ code_hash: sha(code), student: s._id, created_by: req.user._id, expires_at: new Date(Date.now() + 7 * 864e5) }); break; } catch (e) { if (e.code !== 11000) throw e; code = null; }
  }
  if (!code) return res.status(500).json({ message: 'Kod yaratib bo\'lmadi, qayta urining' });
  res.status(201).json({ code, expires_in_days: 7 });
});

/* ---------- ota-ona ---------- */
/** Kod qaysi bolaniki (kod ishlatilgan deb belgilanmaydi): { id, org } yoki null */
async function peekCode(code) {
  const pc = await ParentCode.findOne({ code_hash: sha(String(code || '').replace(/\D/g, '')), used_at: null, expires_at: { $gt: new Date() } }).lean();
  const s = pc && await O.all(() => User.findOne({ _id: pc.student, role: 'student' }).select('org').lean());
  return s ? { id: s._id, org: O.orgOf(s) } : null;
}
async function useCode(code) {
  const pc = await ParentCode.findOneAndUpdate({ code_hash: sha(String(code || '').replace(/\D/g, '')), used_at: null, expires_at: { $gt: new Date() } }, { $set: { used_at: new Date() } }, { new: true });
  return pc ? pc.student : null;
}
const parentRegister = wrap(async (req, res) => {
  const b = req.body || {};
  const phone = User.normPhone(b.phone), password = String(b.password || '');
  if (!phone || password.length < 6) return res.status(400).json({ message: 'Telefon va kamida 6 belgili parol kerak' });
  const who = await peekCode(b.code);
  if (!who) return res.status(400).json({ message: "Kod noto'g'ri yoki muddati o'tgan" });
  await O.run(who.org, async () => { // ota-ona hisobi farzandining markazida ochiladi
    if (await User.exists({ phone })) return res.status(409).json({ message: "Bu telefon bilan hisob bor — kirib, 'Farzand qo'shish' orqali ulang" });
    const child = await useCode(b.code);
    if (!child) return res.status(400).json({ message: "Kod noto'g'ri yoki muddati o'tgan" });
    const full_name = String(b.full_name || '').trim() || `Ota-ona ${phone.slice(-4)}`;
    const u = await User.create({ full_name, phone, role: 'parent', children: [child], password_hash: await bcrypt.hash(password, 10) });
    res.status(201).json({ token: token(u._id), user: { id: u._id, full_name: u.full_name, role: 'parent', phone } });
  });
});
const parentLink = wrap(async (req, res) => {
  const who = await peekCode(req.body?.code);
  if (who && who.org !== O.one()) return res.status(409).json({ message: "Bu farzand boshqa markazda o'qiydi. Chiqish oynasida «Profil qo'shish»ni bosib, shu kod bilan alohida ro'yxatdan o'ting." });
  const child = who && await useCode(req.body?.code);
  if (!child) return res.status(400).json({ message: "Kod noto'g'ri yoki muddati o'tgan" });
  await User.updateOne({ _id: req.user._id }, { $addToSet: { children: child } });
  res.status(200).json({ ok: true });
});
const parentChildren = wrap(async (req, res) => {
  const kids = await User.find({ _id: { $in: req.user.children || [] }, role: 'student' }).lean();
  const sums = await summaries(kids);
  const week = await DayScore.find({ user: { $in: kids.map((k) => k._id) }, date: { $gte: new Date(Date.now() + TZ - 6 * 864e5).toISOString().slice(0, 10) } }).select('user date score on_time').sort({ date: 1 }).lean();
  // bugun ustoz tekshirgan kitob mashqlari (hisoboti ketganlari)
  const bk = new Map((await require('../models/BookScore').aggregate([{ $match: { user: { $in: kids.map((k) => k._id) }, date: today(), dirty: { $ne: true } } }, { $group: { _id: '$user', correct: { $sum: '$correct' }, total: { $sum: '$total' } } }])).map((x) => [String(x._id), { correct: x.correct, total: x.total }]));
  res.status(200).json({ children: sums.map((s, i) => ({ ...s, avatar: kids[i].avatar || '', today_book: bk.get(String(s.id)) || null, subscription: { state: P.isPaused(kids[i]) ? 'paid' : subscriptionInfo(kids[i]).state }, ...(P.isPaused(kids[i]) ? { last_study_date: '', app_open: true } : {}), pause: P.view(kids[i], { pay: true }), week: week.filter((w) => String(w.user) === String(s.id)).map((w) => ({ date: w.date, score: w.score, on_time: w.on_time })) })) });
});

module.exports = { createTeacher, listTeachers, updateTeacher, myStudents, staffSetDay, parentCode, parentRegister, parentLink, parentChildren };
