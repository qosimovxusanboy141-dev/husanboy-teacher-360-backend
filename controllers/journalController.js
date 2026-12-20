/**
 * Ustoz dars jurnali + kitob mashqlari.
 *  GET  /api/journal?group=..&center=YYYY-MM-DD  -> o'tgan 7 va keyingi 7 dars kuni, o'quvchilar, davomat, kitob ballari
 *  PUT  /api/journal/mark  { student_id, date, status, late_min?, reason? }
 *  PUT  /api/journal/note  { student_id, date, participation?, note? }
 *  POST /api/journal/book  { group, level, unit, day, rows:[{ student_id, items:[{ex,title,total,correct}] }] }
 *  GET  /api/journal/log?group=..   (faqat rahbar) -> o'zgarishlar tarixi
 *  Ota-ona: GET /api/parent/excuses · POST /api/parent/excuses/:id { confirm }
 *
 * Qoidalar: ustoz faqat o'z guruhlari; o'tgan kunlarni 7 kungacha o'zgartiradi (rahbar — istalgan);
 * kelajakdagi kunga faqat "sababli" qo'yish mumkin. "Sababli" + sabab -> ota-onaga tasdiq so'rovi.
 */
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const BookScore = require('../models/BookScore');
const JournalLog = require('../models/JournalLog');
const D = require('../lib/dayStatus');
const G = require('../lib/groups');
const { emit, attendanceEvent } = require('../lib/events');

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

const view = wrap(async (req, res) => {
  const groups = await G.listGroups();
  const names = groups.map((g) => g.name).filter((n) => isAdmin(req) || myGroups(req).includes(n));
  if (!names.length) return res.status(200).json({ groups: [], students: [], dates: [] });
  const group = names.includes(req.query.group) ? req.query.group : names[0];
  const g = groups.find((x) => x.name === group) || null;
  const today = D.tashkentNow().date;
  const center = DATE_RE.test(String(req.query.center)) ? req.query.center : today;
  const dates = lessonDates(g, center);
  const students = await User.find({ role: 'student', group_name: group, status: { $ne: 'blocked' } }).select('full_name uid avatar course_day current_day program kids_start').sort({ full_name: 1 }).lean();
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
  const ids = students.map((s) => s._id);
  const att = await Attendance.find({ user: { $in: ids }, date: { $in: dates } }).lean();
  const book = await BookScore.find({ user: { $in: ids } }).sort({ date: -1 }).limit(ids.length * 6).lean();
  const lastBook = new Map(); for (const b of book) if (!lastBook.has(String(b.user))) lastBook.set(String(b.user), { level: b.level, unit: b.unit, day: b.day, correct: b.correct, total: b.total, pct: b.pct, date: b.date });
  res.status(200).json({
    groups: names, group, today, center, dates, course_day, program, kids_day, min_edit: isAdmin(req) ? null : D.addDays(today, -7),
    students: students.map((s) => ({ id: String(s._id), uid: s.uid || null, full_name: s.full_name, avatar: s.avatar || '', book: lastBook.get(String(s._id)) || null })),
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
  const prev = await Attendance.findOne({ user: stu._id, date: b.date }).lean();
  if (b.status === 'clear') {
    await Attendance.deleteOne({ user: stu._id, date: b.date });
  } else {
    const late = b.status === 'late' ? Math.min(120, Math.max(1, Math.round(Number(b.late_min) || 10))) : null;
    const reason = b.status === 'excused' ? String(b.reason || '').trim().slice(0, 200) : '';
    const set = { status: b.status, by: req.user._id, late_min: late, reason };
    // sababli + sabab -> ota-ona tasdig'i kutiladi (allaqachon tasdiqlangan sabab o'zgarmasa — saqlanadi)
    if (b.status === 'excused' && reason) set.parent_state = prev && prev.status === 'excused' && prev.reason === reason && prev.parent_state ? prev.parent_state : 'pending';
    else set.parent_state = null;
    await Attendance.updateOne({ user: stu._id, date: b.date }, { $set: set }, { upsert: true });
    if (set.parent_state === 'pending' && !(prev && prev.parent_state === 'pending' && prev.reason === reason)) {
      const doc = await Attendance.findOne({ user: stu._id, date: b.date }).select('_id').lean();
      await emit({ type: 'excuse', key: `excuse:${doc._id}`, severity: 'warn', actor: req.user, student: stu, notify: ['parents'],
        title: `${stu.full_name}: ${fmt(b.date)} kungi darsga sababli qoldirgan deb belgilandi`, body: `Sabab: «${reason}». Iltimos, xabardor ekaningizni tasdiqlang.`, data: { attendance_id: String(doc._id), date: b.date, reason } });
    }
  }
  await log(req, stu, b.date, 'davomat', prev ? LABEL[prev.status] + (prev.late_min ? ` ${prev.late_min}m` : '') : '', LABEL[b.status] + (b.status === 'late' ? ` ${Math.round(Number(b.late_min) || 10)}m` : ''));
  await attendanceEvent(stu, b.date, b.status, req.user, b.status === 'late' ? { late_min: Math.round(Number(b.late_min) || 10) } : undefined);
  res.status(200).json({ ok: true });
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

/** Kids kitoblari (K1 = 1–100-kunlar, K2 = 101–200-kunlar) 10 kunlik bo'limlarga bo'lingan */
const bookLabel = (level, unit, day) => (level === 'K1' || level === 'K2')
  ? `${level === 'K1' ? 1 : 2}-kitob · ${(level === 'K2' ? 100 : 0) + (unit - 1) * 10 + day}-kun`
  : `${level} · Unit ${unit} · ${day}-kun`;
const book = wrap(async (req, res) => {
  const b = req.body || {};
  if (!['A1', 'A2', 'B1', 'B2', 'K1', 'K2'].includes(b.level) || !(b.unit >= 1 && b.unit <= 20) || !(b.day >= 1 && b.day <= 10) || !Array.isArray(b.rows)) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
  if (!canGroup(req, String(b.group || ''))) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  const ids = b.rows.filter((r) => r && isId(r.student_id)).map((r) => r.student_id);
  const stus = new Map((await User.find({ _id: { $in: ids }, role: 'student', group_name: b.group }).select('_id full_name group_name').lean()).map((u) => [String(u._id), u]));
  const today = D.tashkentNow().date; let saved = 0;
  for (const r of b.rows.slice(0, 60)) {
    const stu = stus.get(String(r.student_id)); if (!stu || !Array.isArray(r.items)) continue;
    const items = r.items.slice(0, 30).map((x) => ({ ex: String(x.ex || '').slice(0, 20), title: String(x.title || '').slice(0, 80), total: Math.max(0, Math.min(100, Math.round(Number(x.total) || 0))), correct: Math.max(0, Math.round(Number(x.correct) || 0)) }))
      .filter((x) => x.total > 0).map((x) => ({ ...x, correct: Math.min(x.correct, x.total) }));
    if (!items.length) continue;
    const total = items.reduce((a, x) => a + x.total, 0), correct = items.reduce((a, x) => a + x.correct, 0), pct = Math.round((correct / total) * 100);
    await BookScore.updateOne({ user: stu._id, level: b.level, unit: b.unit, day: b.day, src: 'class' }, { $set: { group_name: stu.group_name, date: today, items, total, correct, pct, by: req.user._id } }, { upsert: true });
    const weak = items.filter((x) => x.correct / x.total < 0.6).map((x) => x.title).slice(0, 3);
    await emit({ type: 'book_score', key: `book:${stu._id}:${b.level}:${b.unit}:${b.day}`, severity: pct < 50 ? 'warn' : 'info', actor: req.user, student: stu, notify: ['student', 'parents'],
      title: `${stu.full_name}: kitob mashqlari — ${correct}/${total} (${pct}%)`, body: `${bookLabel(b.level, b.unit, b.day)}. ` + items.map((x) => `${x.title}: ${x.correct}/${x.total}`).join(' · ') + (weak.length ? `. Qiyinchilik: ${weak.join(', ')}` : ''), data: { level: b.level, unit: b.unit, day: b.day, pct } });
    saved++;
  }
  res.status(200).json({ ok: true, saved });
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

module.exports = { view, mark, note, book, history, parentExcuses, parentConfirm, lessonDates, dateRule };
