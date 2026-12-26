/**
 * USTOZ DAVOMATI: «Keldim → Darsni boshladim → Darsni tugatdim». Vaqt serverdan olinadi.
 * Aniq vaqtlar faqat rahbar va administratorga ko'rinadi. Ota-onaga: «dars boshlandi» va «dars tugadi + farzand holati».
 *  Ustoz:   GET  /api/shifts/today                      bugungi darslarim
 *           POST /api/shifts/:group/arrive|start|end    { force? }  (end: jurnal bo'sh bo'lsa avval ogohlantiradi)
 *  Rahbar + administrator:
 *           GET  /api/shifts?date=YYYY-MM-DD            kunlik ro'yxat
 *           GET  /api/shifts/month?m=YYYY-MM            oylik yakun  |  /month.xlsx
 */
const mongoose = require('mongoose');
const TeacherShift = require('../models/TeacherShift');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const D = require('../lib/dayStatus');
const { ACTIVE } = require('../lib/pause');
const G = require('../lib/groups');
const { emit } = require('../lib/events');
const { build } = require('../lib/xlsx');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message, ...(e.extra || {}) }); console.error('shift xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const bad = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const ON_TIME_MIN = 5; // shuncha daqiqagacha kechikish "o'z vaqtida" hisoblanadi
const hm = (d) => (d ? new Date(new Date(d).getTime() + 5 * 3600000).toISOString().slice(11, 16) : null);
const plannedAt = (date, time) => (time && /^\d{2}:\d{2}$/.test(time) ? new Date(`${date}T${time}:00+05:00`) : null);
const minutes = (a, b) => (a && b ? Math.round((new Date(b) - new Date(a)) / 60000) : null);
const ST_UZ = { present: 'darsda qatnashdi', late: 'darsga kechikib keldi', excused: 'sababli qatnashmadi', absent: 'darsga kelmadi' };

function timeFor(g, date) {
  const times = g.extra_times instanceof Map ? Object.fromEntries(g.extra_times) : (g.extra_times || {});
  return times[date] || g.lesson_time || '';
}
/** O'rinbosarlik (4-bosqich): shu kuni guruhni boshqa ustoz o'tadimi */
async function substituteOf(group, date) {
  const S = mongoose.models.Substitution; if (!S) return null;
  return S.findOne({ group, from: { $lte: date }, to: { $gte: date }, cancelled: { $ne: true } }).lean();
}

/** Ustozning shu kungi darslari (o'z guruhlari — o'rinbosarga berilganlari bundan mustasno — va o'rinbosar bo'lgan guruhlar) */
async function lessonsFor(teacher, date) {
  const groups = await G.listGroups();
  const out = [];
  for (const g of groups) {
    if (!D.isLessonDay(g, date)) continue;
    const sub = await substituteOf(g.name, date);
    const mine = (teacher.teacher_groups || []).includes(g.name);
    const asSub = sub && String(sub.teacher) === String(teacher._id);
    if (!(mine && !sub) && !asSub) { if (mine && sub) out.push({ group: g.name, time: timeFor(g, date), minutes: g.lesson_minutes || 90, handed_to: sub.teacher_name }); continue; }
    out.push({ group: g.name, time: timeFor(g, date), minutes: g.lesson_minutes || 90, substitute: !!asSub });
  }
  return out.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
}

const view = (s) => (s ? { arrived: hm(s.arrived_at), started: hm(s.started_at), ended: hm(s.ended_at), auto_closed: !!s.auto_closed } : null);

const today = wrap(async (req, res) => {
  const date = D.tashkentNow().date;
  const lessons = await lessonsFor(req.user, date);
  const shifts = await TeacherShift.find({ group: { $in: lessons.map((l) => l.group) }, date }).lean();
  res.status(200).json({ date, lessons: lessons.map((l) => ({ ...l, shift: view(shifts.find((s) => s.group === l.group)) })) });
});

async function parentsOfGroup(group) {
  const studs = await User.find({ role: 'student', group_name: group, status: ACTIVE }).select('_id full_name group_name').lean();
  return studs;
}

const act = (step) => wrap(async (req, res) => {
  const group = String(req.params.group || '');
  const date = D.tashkentNow().date;
  const lesson = (await lessonsFor(req.user, date)).find((l) => l.group === group && !l.handed_to);
  if (!lesson) throw bad(403, "Bugun bu guruhda sizning darsingiz yo'q");
  let s = await TeacherShift.findOne({ group, date });
  if (s && String(s.teacher) !== String(req.user._id)) throw bad(409, `Bu darsni ${s.teacher_name} boshlagan`);
  const now = new Date();
  if (step === 'arrive') {
    if (s && s.arrived_at) throw bad(409, `«Keldim» allaqachon belgilangan (${hm(s.arrived_at)})`);
    s = s || new TeacherShift({ teacher: req.user._id, teacher_name: req.user.full_name || '', group, date, planned: lesson.time, planned_minutes: lesson.minutes, substitute: !!lesson.substitute });
    s.arrived_at = now;
  } else if (step === 'start') {
    if (!s || !s.arrived_at) throw bad(400, "Avval «Keldim» ni bosing");
    if (s.started_at) throw bad(409, 'Dars allaqachon boshlangan');
    s.started_at = now;
  } else {
    if (!s || !s.started_at) throw bad(400, "Avval «Darsni boshladim» ni bosing");
    if (s.ended_at) throw bad(409, 'Dars allaqachon tugatilgan');
    const studs = await parentsOfGroup(group);
    const marks = await Attendance.find({ user: { $in: studs.map((x) => x._id) }, date }).select('user status').lean();
    if (!marks.length && !(req.body && req.body.force)) throw bad(409, "Bugungi davomat hali belgilanmagan. Avval jurnalni to'ldiring yoki baribir tugating.", { journal_missing: true });
    s.ended_at = now;
  }
  await s.save();
  // Xabarlar hamma ota-onaga birdaniga yoziladi: bittalab kutilsa tugma bir necha soniya qotib turardi (push baribir orqa fonda ketadi)
  if (step === 'start') await startMessages(group, date, lesson.substitute ? `Bugun darsni ${req.user.full_name} ustoz o'tmoqda.` : '');
  if (step === 'end') await endMessages(s);
  res.status(200).json({ ok: true, shift: view(s.toObject()) });
});

async function startMessages(group, date, body) {
  const studs = await parentsOfGroup(group);
  await Promise.all(studs.map((st) => emit({ type: 'lesson_start', key: `les:start:${group}:${date}:${st._id}`, student: st, notify: ['parents'], title: `${st.full_name}: ${group} darsi boshlandi`, body })));
}

/** «Dars tugadi» — har ota-onaga farzandining bugungi holati bilan */
async function endMessages(s) {
  const studs = await parentsOfGroup(s.group);
  const marks = new Map((await Attendance.find({ user: { $in: studs.map((x) => x._id) }, date: s.date }).select('user status late_min').lean()).map((a) => [String(a.user), a]));
  await Promise.all(studs.map((st) => {
    const m = marks.get(String(st._id));
    return emit({ type: 'lesson_end', key: `les:end:${s.group}:${s.date}:${st._id}`, student: st, notify: ['parents'], severity: m && m.status === 'absent' ? 'warn' : 'info',
      title: `${st.full_name}: ${s.group} darsi tugadi`, body: m ? `Farzandingiz bugun ${ST_UZ[m.status]}${m.status === 'late' && m.late_min ? ` (${m.late_min} daqiqa)` : ''}.` : 'Davomat hali belgilanmagan.' });
  }));
}

/** Kunlik ro'yxat (rahbar, administrator): rejadagi darslar + belgilar */
async function dayRows(date) {
  const groups = await G.listGroups();
  const shifts = await TeacherShift.find({ date }).lean();
  const teachers = await User.find({ role: 'teacher' }).select('full_name teacher_groups').lean();
  const now = new Date();
  const rows = [];
  for (const g of groups) {
    const s = shifts.find((x) => x.group === g.name);
    if (!D.isLessonDay(g, date) && !s) continue;
    const sub = await substituteOf(g.name, date);
    const t = s ? { name: s.teacher_name } : sub ? { name: sub.teacher_name } : { name: (teachers.find((x) => (x.teacher_groups || []).includes(g.name)) || {}).full_name || '—' };
    const planned = s ? s.planned : timeFor(g, date);
    const pAt = plannedAt(date, planned);
    const late = s && s.arrived_at && pAt ? Math.max(0, minutes(pAt, s.arrived_at)) : null;
    const startLate = s && s.started_at && pAt ? Math.max(0, minutes(pAt, s.started_at)) : null;
    let state = 'waiting';
    if (s && s.ended_at) state = s.auto_closed ? 'auto' : 'done';
    else if (s && s.started_at) state = 'running';
    else if (s && s.arrived_at) state = 'arrived';
    else if (pAt && now > pAt) state = 'missing';
    rows.push({ group: g.name, teacher: t.name, substitute: !!(s ? s.substitute : sub), planned, planned_minutes: s ? s.planned_minutes : g.lesson_minutes || 90,
      arrived: hm(s && s.arrived_at), started: hm(s && s.started_at), ended: hm(s && s.ended_at), late_min: late, start_late_min: startLate, duration: s ? minutes(s.started_at, s.ended_at) : null, state });
  }
  return rows.sort((a, b) => (a.planned || '99').localeCompare(b.planned || '99'));
}
const day = wrap(async (req, res) => {
  const date = D.validDate(req.query.date) ? req.query.date : D.tashkentNow().date;
  res.status(200).json({ date, rows: await dayRows(date) });
});

async function monthSummary(m) {
  const shifts = await TeacherShift.find({ date: { $gte: `${m}-01`, $lte: `${m}-31` } }).lean();
  const by = new Map();
  for (const s of shifts) {
    const x = by.get(s.teacher_name) || { teacher: s.teacher_name, lessons: 0, on_time: 0, late: 0, late_min: 0, minutes: 0, auto_closed: 0, substitute: 0 };
    const pAt = plannedAt(s.date, s.planned);
    const lm = s.arrived_at && pAt ? Math.max(0, minutes(pAt, s.arrived_at)) : 0;
    x.lessons++; if (lm > ON_TIME_MIN) { x.late++; x.late_min += lm; } else x.on_time++;
    x.minutes += minutes(s.started_at, s.ended_at) || 0; if (s.auto_closed) x.auto_closed++; if (s.substitute) x.substitute++;
    by.set(s.teacher_name, x);
  }
  return [...by.values()].map((x) => ({ ...x, hours: Math.round((x.minutes / 60) * 10) / 10, on_time_pct: x.lessons ? Math.round((x.on_time / x.lessons) * 100) : null })).sort((a, b) => a.teacher.localeCompare(b.teacher));
}
const month = wrap(async (req, res) => {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.m)) ? req.query.m : D.tashkentNow().date.slice(0, 7);
  res.status(200).json({ month: m, teachers: await monthSummary(m) });
});
const monthXlsx = wrap(async (req, res) => {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.m)) ? req.query.m : D.tashkentNow().date.slice(0, 7);
  const sum = await monthSummary(m);
  const shifts = await TeacherShift.find({ date: { $gte: `${m}-01`, $lte: `${m}-31` } }).sort({ date: 1 }).lean();
  const buf = build([
    { name: 'Yakun', widths: [24, 10, 12, 12, 14, 12, 12], rows: [['Ustoz', 'Darslar', "O'z vaqtida %", 'Kechikishlar', 'Kechikish (daq)', 'Soatlar', 'Avto yopilgan'], ...sum.map((x) => [x.teacher, x.lessons, x.on_time_pct, x.late, x.late_min, x.hours, x.auto_closed])] },
    { name: 'Kunlar', widths: [12, 22, 14, 10, 10, 10, 10, 10], rows: [['Sana', 'Ustoz', 'Guruh', 'Reja', 'Keldi', 'Boshladi', 'Tugatdi', 'Kechikish'], ...shifts.map((s) => { const pAt = plannedAt(s.date, s.planned); return [s.date, s.teacher_name + (s.substitute ? " (o'rinbosar)" : ''), s.group, s.planned, hm(s.arrived_at), hm(s.started_at), hm(s.ended_at) + (s.auto_closed ? ' (avto)' : ''), s.arrived_at && pAt ? Math.max(0, minutes(pAt, s.arrived_at)) : null]; })] },
  ]);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="ustozlar_davomati_${m}.xlsx"`);
  res.send(buf);
});

/**
 * Har 5 daqiqada: (1) dars boshlanishiga 10 daqiqa qolganda ustoz «Keldim» bosmagan bo'lsa — rahbar va administratorga ogohlantirish;
 * (2) «Tugatdim» bosilmagan dars reja tugaganidan 30 daqiqa keyin avtomatik yopiladi.
 */
async function shiftTick(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return { skipped: 'db' };
  const date = D.tashkentNow(now).date;
  const out = { alerts: 0, closed: 0 };
  const staff = (await User.find({ role: { $in: ['admin', 'administrator'] } }).select('_id').lean()).map((u) => u._id);
  for (const r of await dayRows(date)) {
    const pAt = plannedAt(date, r.planned);
    if (!pAt || r.arrived) continue;
    if (now >= new Date(pAt.getTime() - 10 * 60000) && now <= new Date(pAt.getTime() + 120 * 60000)) {
      await emit({ type: 'teacher_late', key: `tlate:${r.group}:${date}`, severity: 'critical', to: staff, actor_name: 'Ustoz davomati', group: r.group,
        title: `${r.group}: ustoz hali kelmadi`, body: `${r.teacher} · dars ${r.planned} da boshlanadi, «Keldim» belgilanmagan.` });
      out.alerts++;
    }
  }
  const open = await TeacherShift.find({ date: { $lte: date }, started_at: { $ne: null }, ended_at: null });
  for (const s of open) {
    const pAt = plannedAt(s.date, s.planned) || s.started_at;
    const due = new Date(pAt.getTime() + ((s.planned_minutes || 90) + 30) * 60000);
    if (now < due) continue;
    s.ended_at = new Date(pAt.getTime() + (s.planned_minutes || 90) * 60000); s.auto_closed = true;
    await s.save(); await endMessages(s); out.closed++;
  }
  return out;
}

module.exports = { today, act, day, month, monthXlsx, shiftTick, lessonsFor, monthSummary, ON_TIME_MIN };
