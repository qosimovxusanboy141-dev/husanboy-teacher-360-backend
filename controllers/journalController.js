/**
 * Ustoz dars jurnali + kitob mashqlari.
 *  GET  /api/journal?group=..&center=YYYY-MM-DD  -> o'tgan 7 va keyingi 7 dars kuni, o'quvchilar, davomat, kitob ballari
 *  PUT  /api/journal/mark  { student_id, date, status, late_min?, reason? }
 *  PUT  /api/journal/note  { student_id, date, participation?, note? }
 *  Kitob ballari: bookGradeController.js
 *  GET  /api/journal/log?group=..   (faqat rahbar) -> o'zgarishlar tarixi
 *  POST /api/journal/ask { student_id, date, accept }  — ota-ona yozgan sababni qabul qilish yoki rad etish
 *  Ota-ona: GET /api/parent/attendance?child=&m=YYYY-MM · POST /api/parent/attendance/reason { child, date, reason }
 *  Ota-ona: GET /api/parent/excuses · POST /api/parent/excuses/:id { confirm }
 *
 * Qoidalar: ustoz faqat o'z guruhlari; o'tgan kunlarni 7 kungacha o'zgartiradi (rahbar — istalgan);
 * kelajakdagi kunga faqat "sababli" qo'yish mumkin. "Sababli" + sabab -> ota-onaga tasdiq so'rovi.
 * Muzlatilgan o'quvchiga «Keldi» belgilansa — muzlatish ochiladi, rahbarga xabar boradi (lib/pause.js).
 */
const User = require('../models/User');
const { parentPhones, phonesOf } = require('../lib/contactPhones');
const Attendance = require('../models/Attendance');
const BookScore = require('../models/BookScore');
const JournalLog = require('../models/JournalLog');
const D = require('../lib/dayStatus');
const G = require('../lib/groups');
const Event = require('../models/Event');
const { emit, attendanceEvent } = require('../lib/events');
const { countMarks, attPct } = require('../lib/attendance');
const P = require('../lib/pause');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('journal xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const isAdmin = (req) => req.user.role === 'admin';
const myGroups = (req) => (req.user.teacher_groups || []).map(String);
const canGroup = (req, g) => isAdmin(req) || (!!g && myGroups(req).includes(g));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS = ['present', 'late', 'excused', 'absent', 'clear'];
const LABEL = { present: 'Keldi', late: 'Kechikdi', excused: 'Sababli', absent: 'Kelmadi', clear: "bo'sh" };
const fmt = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** Ustoz uchun sana chegarasi */
function dateRule(req, date, status) {
  const today = D.tashkentNow().date;
  if (date > today) return status === 'excused' || status === 'clear' ? null : "Kelajakdagi kunga faqat «Sababli» qo'yish mumkin";
  if (!isAdmin(req) && date < D.addDays(today, -7)) return "7 kundan eski davomatni faqat rahbar o'zgartira oladi";
  return null;
}

function lessonDates(group, center) {
  const past = [], next = [];
  for (let i = 1, d = D.addDays(center, -1); past.length < 7 && i < 40; i++, d = D.addDays(d, -1)) if (D.isLessonDay(group, d)) past.unshift(d);
  for (let i = 1, d = D.addDays(center, 1); next.length < 7 && i < 40; i++, d = D.addDays(d, 1)) if (D.isLessonDay(group, d)) next.push(d);
  return [...past, center, ...next];
}

async function log(req, stu, date, field, from, to) {
  if (String(from ?? '') === String(to ?? '')) return;
  await JournalLog.create({ by: req.user._id, by_name: req.user.full_name || '', student: stu._id, student_name: stu.full_name, group_name: stu.group_name, date, field, from: String(from ?? ''), to: String(to ?? '') }).catch(() => {});
}

/** Guruhning o'rtacha kurs kuni va dasturi (kitob doskasi shu kundan ochiladi) */
async function classInfo(students) {
  const cds = students.map((s) => s.course_day || s.current_day || 1).sort((a, b) => a - b);
  const course_day = cds.length ? cds[Math.floor(cds.length / 2)] : 1;
  // Kids guruhi: o'quvchilarning ko'pchiligi 200 kunlik kids dasturida bo'lsa, kitob mashqlari kids kitobidan
  const kidsN = students.filter((s) => s.program === 'kids').length;
  const program = students.length && kidsN * 2 > students.length ? 'kids' : 'main';
  let kids_day = null;
  if (program === 'kids') {
    const ks = await require('../models/KidsState').find({ user: { $in: students.map((s) => s._id) } }).select('user day').lean();
    const km = new Map(ks.map((k) => [String(k.user), k.day]));
    const kd = students.filter((s) => s.program === 'kids').map((s) => Math.min(200, Math.max(1, Number(km.get(String(s._id))) || s.kids_start || 1))).sort((a, b) => a - b);
    kids_day = kd[Math.floor(kd.length / 2)] || 1;
  }
  return { course_day, program, kids_day };
}
/** Har o'quvchining oxirgi kitob natijasi */
async function lastBooks(ids) {
  const rows = await BookScore.aggregate([{ $match: { user: { $in: ids } } }, { $sort: { date: -1, updatedAt: -1 } }, { $group: { _id: '$user', b: { $first: { level: '$level', unit: '$unit', day: '$day', correct: '$correct', total: '$total', pct: '$pct', date: '$date' } } } }]);
  return new Map(rows.map((r) => [String(r._id), r.b]));
}

const view = wrap(async (req, res) => {
  const groups = await G.listGroups();
  const names = groups.map((g) => g.name).filter((n) => isAdmin(req) || myGroups(req).includes(n));
  if (!names.length) return res.status(200).json({ groups: [], students: [], dates: [] });
  const group = names.includes(req.query.group) ? req.query.group : names[0];
  const g = groups.find((x) => x.name === group) || null;
  const today = D.tashkentNow().date;
  const center = DATE_RE.test(String(req.query.center)) ? req.query.center : today;
  const dates = lessonDates(g, center);
  const students = await User.find({ role: 'student', group_name: group, status: P.ACTIVE }).select('full_name uid avatar course_day current_day program kids_start phone contact_phone parent_contact').sort({ full_name: 1 }).lean();
  const { course_day, program, kids_day } = await classInfo(students);
  const ids = students.map((s) => s._id);
  const att = await Attendance.find({ user: { $in: ids }, date: { $in: dates } }).lean();
  const lastBook = await lastBooks(ids);
  const parents = await parentPhones(ids);
  res.status(200).json({
    groups: names, group, today, center, dates, course_day, program, kids_day, min_edit: isAdmin(req) ? null : D.addDays(today, -7),
    students: students.map((s) => ({ id: String(s._id), uid: s.uid || null, full_name: s.full_name, avatar: s.avatar || '', book: lastBook.get(String(s._id)) || null, ...phonesOf(s, parents) })),
    marks: att.map((a) => ({ student_id: String(a.user), date: a.date, status: a.status, late_min: a.late_min, reason: a.reason, parent_state: a.parent_state, participation: a.participation, note: a.note })),
  });
});

const mark = wrap(async (req, res) => {
  const b = req.body || {};
  if (!isId(b.student_id) || !DATE_RE.test(String(b.date)) || !STATUS.includes(b.status)) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
  const stu = await User.findOne({ _id: b.student_id, role: 'student' }).select('_id full_name group_name').lean();
  if (!stu) return res.status(404).json({ message: "O'quvchi topilmadi" });
  if (!canGroup(req, stu.group_name)) return res.status(403).json({ message: "Bu o'quvchi sizning guruhingizda emas" });
  const bad = dateRule(req, b.date, b.status); if (bad) return res.status(403).json({ message: bad });
  const pz = await P.onMark(stu._id, b.date, b.status, req.user);
  if (pz.error) return res.status(409).json({ message: pz.error });
  if (pz.frozen) b.status = 'clear'; // adashib bosilgan «Keldi» qaytarildi: muzlatish tiklandi, bu kunga belgi yozilmaydi
  const flag = pz.frozen ? { frozen: true } : pz.resumed ? { resumed: true } : {};
  const prev = await Attendance.findOne({ user: stu._id, date: b.date }).lean();
  // Xuddi shu belgi qayta kelsa (tugma ikki marta bosildi yoki internet uzilib qayta yuborildi): ota-onaga ikkinchi xabar ketmaydi
  if (prev && prev.status === b.status && (b.status !== 'late' || prev.late_min === Math.min(120, Math.max(1, Math.round(Number(b.late_min) || 10)))) && (b.status !== 'excused' || (prev.reason || '') === String(b.reason || '').trim().slice(0, 200))
    && (await Event.exists({ key: `att:${stu._id}:${b.date}` }))) return res.status(200).json({ ok: true, same: true, ...flag });
  if (b.status === 'clear') {
    await Attendance.deleteOne({ user: stu._id, date: b.date });
  } else {
    const late = b.status === 'late' ? Math.min(120, Math.max(1, Math.round(Number(b.late_min) || 10))) : null;
    const reason = b.status === 'excused' ? String(b.reason || '').trim().slice(0, 200) : '';
    const set = { status: b.status, by: req.user._id, late_min: late, reason };
    // sababli + sabab -> ota-ona tasdig'i kutiladi (allaqachon tasdiqlangan sabab o'zgarmasa — saqlanadi)
    if (b.status === 'excused' && reason) set.parent_state = prev && prev.status === 'excused' && prev.reason === reason && prev.parent_state ? prev.parent_state : 'pending';
    else set.parent_state = null;
    // Ota-ona yozgan sabab: ustoz o'zi «Sababli» bossa — qabul qilingan bo'ladi; holat o'zgarsa — bekor bo'ladi
    if (b.status === 'excused' && prev && prev.ask_state === 'pending' && (!reason || reason === prev.ask_reason)) Object.assign(set, { reason: prev.ask_reason, parent_state: 'confirmed', ask_state: 'accepted' });
    else if (!(prev && prev.status === b.status)) Object.assign(set, { ask_state: null, ask_reason: '' });
    await Attendance.updateOne({ user: stu._id, date: b.date }, { $set: set }, { upsert: true });
    if (set.parent_state === 'pending' && !(prev && prev.parent_state === 'pending' && prev.reason === reason)) {
      const doc = await Attendance.findOne({ user: stu._id, date: b.date }).select('_id').lean();
      await emit({ type: 'excuse', key: `excuse:${doc._id}`, severity: 'warn', actor: req.user, student: stu, notify: ['parents'],
        title: `${stu.full_name}: ${fmt(b.date)} kungi darsga sababli qoldirgan deb belgilandi`, body: `Sabab: «${reason}». Iltimos, xabardor ekaningizni tasdiqlang.`, data: { attendance_id: String(doc._id), date: b.date, reason } });
    }
  }
  await log(req, stu, b.date, 'davomat', prev ? LABEL[prev.status] + (prev.late_min ? ` ${prev.late_min}m` : '') : '', LABEL[b.status] + (b.status === 'late' ? ` ${Math.round(Number(b.late_min) || 10)}m` : ''));
  await attendanceEvent(stu, b.date, b.status, req.user, b.status === 'late' ? { late_min: Math.round(Number(b.late_min) || 10) } : undefined);
  res.status(200).json({ ok: true, ...flag });
});

const note = wrap(async (req, res) => {
  const b = req.body || {};
  if (!isId(b.student_id) || !DATE_RE.test(String(b.date))) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
  const stu = await User.findOne({ _id: b.student_id, role: 'student' }).select('_id full_name group_name').lean();
  if (!stu || !canGroup(req, stu.group_name)) return res.status(403).json({ message: "Bu o'quvchi sizning guruhingizda emas" });
  const bad = dateRule(req, b.date, 'present'); if (bad) return res.status(403).json({ message: bad });
  const prev = await Attendance.findOne({ user: stu._id, date: b.date }).lean();
  if (!prev) return res.status(400).json({ message: 'Avval davomatni belgilang' });
  const set = {};
  if (b.participation !== undefined) { const p = b.participation === null || b.participation === '' ? null : Number(b.participation); if (p !== null && !(p >= 0 && p <= 5)) return res.status(400).json({ message: "Faollik 0–5 oralig'ida" }); set.participation = p === null ? null : Math.round(p * 10) / 10; }
  if (b.note !== undefined) set.note = String(b.note || '').trim().slice(0, 300);
  await Attendance.updateOne({ _id: prev._id }, { $set: set });
  if ('participation' in set) await log(req, stu, b.date, 'faollik', prev.participation, set.participation);
  if ('note' in set) await log(req, stu, b.date, 'izoh', prev.note, set.note);
  if (set.note && set.note !== prev.note) await emit({ type: 'teacher_note', key: `note:${prev._id}`, actor: req.user, student: stu, notify: ['student', 'parents'], title: `${stu.full_name}: ustoz izohi (${fmt(b.date)})`, body: set.note });
  res.status(200).json({ ok: true });
});

const history = wrap(async (req, res) => {
  const q = {}; if (typeof req.query.group === 'string' && req.query.group) q.group_name = req.query.group;
  if (isId(req.query.student)) q.student = req.query.student;
  const rows = await JournalLog.find(q).sort({ createdAt: -1 }).limit(200).lean();
  res.status(200).json({ log: rows.map((r) => ({ id: String(r._id), by: r.by_name, student: r.student_name, group: r.group_name, date: r.date, field: r.field, from: r.from, to: r.to, at: r.createdAt })) });
});

/* ---------- ota-ona: sababni tasdiqlash ---------- */
const parentExcuses = wrap(async (req, res) => {
  const kids = (req.user.children || []);
  const rows = await Attendance.find({ user: { $in: kids }, parent_state: 'pending' }).sort({ date: -1 }).limit(20).lean();
  const names = new Map((await User.find({ _id: { $in: kids } }).select('full_name').lean()).map((u) => [String(u._id), u.full_name]));
  res.status(200).json({ excuses: rows.map((a) => ({ id: String(a._id), student_name: names.get(String(a.user)) || '', date: a.date, reason: a.reason })) });
});

const parentConfirm = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Topilmadi' });
  const a = await Attendance.findOne({ _id: req.params.id, user: { $in: req.user.children || [] }, parent_state: 'pending' });
  if (!a) return res.status(404).json({ message: "So'rov topilmadi yoki allaqachon javob berilgan" });
  const confirm = !!(req.body && req.body.confirm);
  const stu = await User.findById(a.user).select('_id full_name group_name').lean();
  a.parent_state = confirm ? 'confirmed' : 'denied'; a.parent_by = req.user._id;
  if (!confirm) a.status = 'absent';
  await a.save();
  await JournalLog.create({ by: req.user._id, by_name: (req.user.full_name || 'Ota-ona') + ' (ota-ona)', student: stu._id, student_name: stu.full_name, group_name: stu.group_name, date: a.date, field: 'sabab tasdig‘i', from: 'kutilmoqda', to: confirm ? 'tasdiqlandi' : 'rad etildi (sababsiz)' }).catch(() => {});
  await emit({ type: 'excuse', key: `excuse:${a._id}`, severity: confirm ? 'info' : 'critical', actor: req.user, student: stu, notify: ['parents', 'teachers'],
    title: confirm ? `${stu.full_name}: ota-ona sababni tasdiqladi (${fmt(a.date)})` : `${stu.full_name}: ota-ona sababdan xabardor emas — sababsiz (${fmt(a.date)})`, body: `Sabab: «${a.reason}»`, data: { attendance_id: String(a._id), confirm } });
  if (!confirm) await attendanceEvent(stu, a.date, 'absent', req.user);
  res.status(200).json({ ok: true, state: a.parent_state });
});

/* ---------- ota-ona: farzand davomati (oy) va sabab yozish ---------- */
const ASK_DAYS = 7, ANSWER_DAYS = 14; // ota-ona 7 kun ichida yozadi, ustoz 14 kun ichida javob beradi
const ownChild = (req, id) => isId(id) && (req.user.children || []).some((c) => String(c) === String(id));
const canAsk = (a, today) => a.status === 'absent' && a.date <= today && a.date >= D.addDays(today, -ASK_DAYS) && a.ask_state !== 'pending';

const parentAttendance = wrap(async (req, res) => {
  if (!ownChild(req, req.query.child)) return res.status(404).json({ message: 'Farzand topilmadi' });
  const stu = await User.findOne({ _id: req.query.child, role: 'student' }).select(P.SEL).lean();
  if (!stu) return res.status(404).json({ message: 'Farzand topilmadi' });
  const today = D.tashkentNow().date;
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.m)) ? String(req.query.m) : today.slice(0, 7);
  const g = (await G.listGroups()).find((x) => x.name === stu.group_name) || null;
  const rows = await Attendance.find({ user: stu._id, date: { $gte: `${m}-01`, $lte: `${m}-31` } }).sort({ date: 1 }).lean();
  const lessons = [];
  if (g) for (let d = `${m}-01`; d.slice(0, 7) === m; d = D.addDays(d, 1)) if (D.isLessonDay(g, d)) lessons.push(d);
  const c = countMarks(rows), last = D.addDays(`${m}-01`, 31);
  // Shu oydagi muzlatilgan kunlar: [[birinchi kun, oxirgi kun | null], ...]
  const frozen = P.ranges(stu).filter(([a, b]) => a < last && (b === null || b > `${m}-01`)).map(([a, b]) => [a, b ? D.addDays(b, -1) : null]);
  res.status(200).json({
    pause: P.view(stu, { pay: true }), frozen,
    child: { id: String(stu._id), full_name: stu.full_name, group_name: stu.group_name || null }, month: m, today, lessons, stats: { ...c, pct: attPct(c) },
    days: rows.map((a) => ({ id: String(a._id), date: a.date, status: a.status, late_min: a.late_min, reason: a.reason || '', parent_state: a.parent_state, note: a.note || '', participation: a.participation, ask_state: a.ask_state || null, ask_reason: a.ask_reason || '', can_ask: canAsk(a, today) })),
  });
});

const parentReason = wrap(async (req, res) => {
  const b = req.body || {}, reason = String(b.reason || '').replace(/\s+/g, ' ').trim().slice(0, 200), today = D.tashkentNow().date;
  if (!ownChild(req, b.child)) return res.status(404).json({ message: 'Farzand topilmadi' });
  if (!DATE_RE.test(String(b.date)) || reason.length < 2) return res.status(400).json({ message: 'Sababni yozing' });
  const a = await Attendance.findOne({ user: b.child, date: b.date }).lean();
  if (!a || a.status !== 'absent') return res.status(409).json({ message: "Bu kun «Kelmadi» deb belgilanmagan" });
  if (a.ask_state === 'pending') return res.status(409).json({ message: 'Sabab yuborilgan, ustoz javobi kutilmoqda' });
  if (!canAsk(a, today)) return res.status(403).json({ message: `Sababni ${ASK_DAYS} kun ichida yozish mumkin` });
  // holat shu orada o'zgargan bo'lsa (ustoz to'g'rilagan) — yozilmaydi
  const r = await Attendance.updateOne({ _id: a._id, status: 'absent', ask_state: { $ne: 'pending' } }, { $set: { ask_reason: reason, ask_state: 'pending', ask_by: req.user._id } });
  if (!r.modifiedCount) return res.status(409).json({ message: "Holat o'zgargan, sahifani yangilang" });
  const stu = await User.findById(a.user).select('_id full_name group_name').lean();
  await JournalLog.create({ by: req.user._id, by_name: (req.user.full_name || 'Ota-ona') + ' (ota-ona)', student: stu._id, student_name: stu.full_name, group_name: stu.group_name, date: a.date, field: 'ota-ona sababi', from: '', to: reason }).catch(() => {});
  await emit({ type: 'excuse', key: `ask:${a._id}`, severity: 'warn', actor: req.user, student: stu, notify: ['teachers'], title: `${stu.full_name}: ota-ona sabab yozdi (${fmt(a.date)})`, body: `Sabab: «${reason}». Jurnalda qabul qiling yoki rad eting.`, data: { attendance_id: String(a._id), date: a.date, reason } });
  res.status(200).json({ ok: true });
});

const answerAsk = wrap(async (req, res) => {
  const b = req.body || {}, accept = b.accept === true, today = D.tashkentNow().date;
  if (!isId(b.student_id) || !DATE_RE.test(String(b.date)) || typeof b.accept !== 'boolean') return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
  const stu = await User.findOne({ _id: b.student_id, role: 'student' }).select('_id full_name group_name').lean();
  if (!stu || !canGroup(req, stu.group_name)) return res.status(403).json({ message: "Bu o'quvchi sizning guruhingizda emas" });
  if (!isAdmin(req) && b.date < D.addDays(today, -ANSWER_DAYS)) return res.status(403).json({ message: `${ANSWER_DAYS} kundan eski so'rovga faqat rahbar javob beradi` });
  const a = await Attendance.findOne({ user: stu._id, date: b.date, status: 'absent', ask_state: 'pending' }).lean();
  if (!a) return res.status(409).json({ message: "So'rov topilmadi yoki allaqachon javob berilgan" });
  const set = accept ? { status: 'excused', reason: a.ask_reason, parent_state: 'confirmed', parent_by: a.ask_by, ask_state: 'accepted', by: req.user._id } : { ask_state: 'declined' };
  const r = await Attendance.updateOne({ _id: a._id, status: 'absent', ask_state: 'pending' }, { $set: set });
  if (!r.modifiedCount) return res.status(409).json({ message: "So'rovga allaqachon javob berilgan" });
  await log(req, stu, b.date, 'davomat', 'Kelmadi', accept ? `Sababli (${a.ask_reason})` : 'Kelmadi (sabab rad etildi)');
  await emit({ type: 'excuse', key: `ask:${a._id}`, actor: req.user, student: stu, notify: ['parents'], title: `${stu.full_name}: ustoz sababni ${accept ? 'qabul qildi' : 'qabul qilmadi'} (${fmt(b.date)})`, body: accept ? `Bu kun «Sababli» bo'ldi: ${a.ask_reason}` : `Bu kun «Kelmadi» bo'lib qoladi. Savolingiz bo'lsa, ustozga yozing.`, data: { attendance_id: String(a._id), accept } });
  // oldingi «kelmadi» xabari ro'yxatda eskirib qolmasin (yangi push yuborilmaydi)
  if (accept) await Event.updateOne({ key: `att:${stu._id}:${b.date}` }, { $set: { title: `${stu.full_name}: Sababli qoldirdi`, severity: 'info' } }).catch(() => {});
  res.status(200).json({ ok: true, status: accept ? 'excused' : 'absent' });
});

module.exports = { parentAttendance, parentReason, answerAsk, view, mark, note, history, parentExcuses, parentConfirm, lessonDates, dateRule, classInfo, lastBooks };
