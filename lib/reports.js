/**
 * Avtomatik hisobotlar (Toshkent vaqti). Har biri voqealar markaziga 'report' turi bilan tushadi:
 *  - Ota-ona: kunlik 20:30, haftalik yakshanba 20:00, oylik oyning oxirgi kuni 20:45
 *  - Ustoz: kunlik 21:05 (guruhlari bo'yicha)
 *  - Rahbar: kunlik 21:30, haftalik yakshanba 21:30
 * Har hisobot kuniga bir marta: ReportRun dagi noyob kalit qayta yuborishdan saqlaydi (bir nechta server bo'lsa ham).
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const CourseState = require('../models/CourseState');
const KidsState = require('../models/KidsState');
const Attendance = require('../models/Attendance');
const DayScore = require('../models/DayScore');
const BookScore = require('../models/BookScore');
const HomeworkSubmission = require('../models/HomeworkSubmission');
const Event = require('../models/Event');
const D = require('./dayStatus');
const G = require('./groups');
const { emit } = require('./events');
const { attCame, attBase, attPct } = require('./attendance');
const P = require('./pause');
const O = require('./org');

const ReportRun = mongoose.models.ReportRun || mongoose.model('ReportRun', new mongoose.Schema({ key: { type: String, unique: true } }, { timestamps: true }));
const fmt = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const inRange = (d, from, to) => d >= from && d <= to;
const ST_UZ = { present: 'keldi', late: 'kechikdi', excused: 'sababli', absent: 'kelmadi' };

async function claim(k) { // har markazning hisoboti alohida belgilanadi
  try { await ReportRun.create({ key: O.key(k) }); return true; } catch (e) { if (e && e.code === 11000) return false; throw e; }
}

/** O'quvchilar bo'yicha [from..to] oralig'idagi ko'rsatkichlar */
async function collect(students, from, to) {
  const ids = students.map((s) => s._id);
  const groups = new Map((await G.listGroups()).map((g) => [g.name, g]));
  const done = new Map();
  for (const c of await CourseState.find({ user: { $in: ids } }).select('user state.pts state.d').lean()) done.set(String(c.user), D.completionDates(c.state));
  for (const k of await KidsState.find({ user: { $in: ids } }).select('user data').lean()) {
    let log = {}; try { log = JSON.parse(k.data || '{}').log || {}; } catch (e) { log = {}; }
    const set = done.get(String(k.user)) || new Set();
    for (const [d, n] of Object.entries(log)) if (Number(n) > 0 && Number.isInteger(Number(d))) set.add(new Date(Number(d) * 864e5).toISOString().slice(0, 10));
    done.set(String(k.user), set);
  }
  const att = await Attendance.find({ user: { $in: ids }, date: { $gte: from, $lte: to } }).lean();
  const sc = await DayScore.find({ user: { $in: ids }, date: { $gte: from, $lte: to } }).select('user date score').lean();
  const bk = await BookScore.find({ user: { $in: ids }, date: { $gte: from, $lte: to } }).lean();
  const fromD = new Date(from + 'T00:00:00+05:00'), toD = new Date(D.addDays(to, 1) + 'T00:00:00+05:00');
  const hw = await HomeworkSubmission.find({ user: { $in: ids }, createdAt: { $gte: fromD, $lt: toD } }).select('user').lean();
  const off = await P.rangesOf(ids); // muzlatilgan kunlar dars kuni hisoblanmaydi
  const out = new Map();
  for (const s of students) {
    const id = String(s._id), g = groups.get(s.group_name) || null, pz = off.get(id) || [];
    let lessonDays = 0; for (let d = from; d <= to; d = D.addDays(d, 1)) if (D.isLessonDay(g, d) && !P.inRanges(pz, d)) lessonDays++;
    const days = [...(done.get(id) || [])].filter((d) => inRange(d, from, to));
    const a = att.filter((x) => String(x.user) === id);
    const cnt = { present: 0, late: 0, excused: 0, absent: 0 }; a.forEach((x) => { cnt[x.status] = (cnt[x.status] || 0) + 1; });
    const parts = a.map((x) => x.participation).filter((p) => p !== null && p !== undefined);
    const scores = sc.filter((x) => String(x.user) === id).map((x) => x.score);
    const books = bk.filter((x) => String(x.user) === id);
    const bc = books.reduce((t, x) => t + x.correct, 0), bt = books.reduce((t, x) => t + x.total, 0);
    const weak = books.flatMap((x) => x.items).filter((x) => x.total && x.correct / x.total < 0.6).map((x) => x.title.replace(/^[^:]*:\s*/, ''));
    out.set(id, {
      lessonDays, done: days.length, att: cnt, marks: a, late_min: a.reduce((t, x) => t + (x.late_min || 0), 0),
      part: parts.length ? Math.round((parts.reduce((t, p) => t + p, 0) / parts.length) * 10) / 10 : null,
      score: scores.length ? Math.round(scores.reduce((t, p) => t + p, 0) / scores.length) : null,
      book: bt ? { correct: bc, total: bt, pct: pct(bc, bt) } : null, weak: [...new Set(weak)].slice(0, 3),
      hw: hw.filter((x) => String(x.user) === id).length, notes: a.map((x) => x.note).filter(Boolean),
    });
  }
  return out;
}

const studentsQ = (extra = {}) => User.find({ role: 'student', status: P.ACTIVE, ...extra }).select('full_name group_name program').lean();
async function withParents(students) {
  const par = await User.find({ role: 'parent', children: { $in: students.map((s) => s._id) } }).select('children').lean();
  const has = new Set(par.flatMap((p) => (p.children || []).map(String)));
  return students.filter((s) => has.has(String(s._id)));
}

/* ---------------- Ota-ona ---------------- */
async function parentDaily(today) {
  const studs = await withParents(await studentsQ());
  const data = await collect(studs, today, today);
  const groups = new Map((await G.listGroups()).map((g) => [g.name, g]));
  const voc = new Map((await require('../models/VocabScore').find({ user: { $in: studs.map((s) => s._id) }, date: today }).select('user pct words').lean()).map((v) => [String(v.user), v]));
  let n = 0;
  for (const s of studs) {
    const r = data.get(String(s._id)); const m = r.marks[0]; const v = voc.get(String(s._id));
    const lesson = D.isLessonDay(groups.get(s.group_name) || null, today);
    if (!m && !r.done && !r.book && !lesson) continue;
    const parts = [];
    if (m) parts.push(`Darsga ${ST_UZ[m.status]}${m.status === 'late' && m.late_min ? ` (${m.late_min} daqiqa)` : ''}`);
    else if (lesson) parts.push('Davomat hali belgilanmagan');
    parts.push(r.done ? `Kunlik dars: bajarildi${r.score !== null ? ` (ball ${r.score})` : ''}` : 'Kunlik dars: bajarilmadi');
    if (v) parts.push(`Lug'at testi: ${v.pct}%${v.words ? ` (${v.words} so'z)` : ''}`);
    else if (s.program !== 'kids') parts.push("Lug'at testi: ishlanmadi");
    if (r.book) parts.push(`Kitob mashqlari: ${r.book.correct}/${r.book.total} (${r.book.pct}%)`);
    if (m && m.participation !== null && m.participation !== undefined) parts.push(`Faollik: ${m.participation}/5`);
    if (r.hw) parts.push(`Uy vazifasi topshirildi: ${r.hw}`);
    if (m && m.note) parts.push(`Ustoz izohi: ${m.note}`);
    await emit({ type: 'report', key: `rep:pd:${s._id}:${today}`, student: s, notify: ['parents'], title: `${s.full_name}: kunlik hisobot (${fmt(today)})`, body: parts.join(' · '), severity: !r.done || (m && m.status === 'absent') ? 'warn' : 'info', data: { kind: 'daily', from: today, to: today, ...r, marks: undefined } });
    n++;
  }
  return n;
}

async function parentPeriod(today, days, kind) {
  const from = D.addDays(today, -(days - 1));
  const studs = await withParents(await studentsQ());
  const data = await collect(studs, from, today);
  const label = kind === 'weekly' ? 'haftalik' : 'oylik';
  for (const s of studs) {
    const r = data.get(String(s._id));
    const came = attCame(r.att), base = attBase(r.att);
    const parts = [
      `Kunlik dars: ${r.done}/${r.lessonDays || r.done} kun`,
      base || r.att.excused ? `Darsga keldi: ${came}/${base}${r.att.absent ? ` (${r.att.absent} marta kelmadi)` : ''}${r.att.excused ? `, sababli ${r.att.excused}` : ''}${r.att.late ? `, ${r.att.late} marta kechikdi` : ''}` : null,
      r.score !== null ? `O'rtacha ball: ${r.score}` : null,
      r.book ? `Kitob mashqlari: ${r.book.pct}%` : null,
      r.part !== null ? `Faollik: ${r.part}/5` : null,
      r.hw ? `Uy vazifalari: ${r.hw}` : null,
      r.weak.length ? `Qiyinchilik: ${r.weak.join(', ')}` : null,
    ].filter(Boolean);
    const bad = r.lessonDays && r.done / r.lessonDays < 0.6;
    await emit({ type: 'report', key: `rep:p${kind[0]}:${s._id}:${today}`, student: s, notify: kind === 'weekly' ? ['parents', 'student'] : ['parents'], severity: bad ? 'warn' : 'info',
      title: `${s.full_name}: ${label} hisobot (${fmt(from)}–${fmt(today)})`, body: parts.join(' · '), data: { kind, from, to: today, ...r, marks: undefined } });
  }
  return studs.length;
}

/* ---------------- Ustoz ---------------- */
async function teacherDaily(today) {
  const teachers = await User.find({ role: 'teacher', status: { $ne: 'blocked' } }).select('full_name teacher_groups').lean();
  const groups = new Map((await G.listGroups()).map((g) => [g.name, g]));
  let n = 0;
  for (const t of teachers) {
    const gs = (t.teacher_groups || []).filter(Boolean); if (!gs.length) continue;
    const studs = await studentsQ({ group_name: { $in: gs } }); if (!studs.length) continue;
    const data = await collect(studs, today, today);
    const pend = await Attendance.countDocuments({ user: { $in: studs.map((s) => s._id) }, parent_state: 'pending' });
    const lines = []; const stats = [];
    for (const g of gs) {
      const ss = studs.filter((s) => s.group_name === g); if (!ss.length) continue;
      const lesson = D.isLessonDay(groups.get(g) || null, today);
      const rs = ss.map((s) => ({ s, r: data.get(String(s._id)) }));
      const marked = rs.filter((x) => x.r.marks.length);
      const absent = rs.filter((x) => x.r.marks[0] && x.r.marks[0].status === 'absent').map((x) => x.s.full_name.split(' ')[0]);
      const notDone = rs.filter((x) => !x.r.done).map((x) => x.s.full_name.split(' ')[0]);
      const st = { group: g, total: ss.length, lesson, marked: marked.length, came: rs.filter((x) => x.r.marks[0] && ['present', 'late'].includes(x.r.marks[0].status)).length, absent, not_done: notDone };
      stats.push(st);
      lines.push(`${g}: ` + [lesson ? (marked.length ? `${st.came}/${ss.length} keldi` : 'jurnal to\'ldirilmagan') : 'dars kuni emas',
        absent.length ? `kelmadi: ${absent.slice(0, 5).join(', ')}` : null, `kunlik dars ${ss.length - notDone.length}/${ss.length}`,
        notDone.length ? `qilmadi: ${notDone.slice(0, 5).join(', ')}${notDone.length > 5 ? '…' : ''}` : null].filter(Boolean).join(', '));
    }
    if (pend) lines.push(`Ota-ona tasdig'i kutilmoqda: ${pend}`);
    const missing = stats.some((x) => x.lesson && !x.marked);
    await emit({ type: 'report', key: `rep:td:${t._id}:${today}`, to: [t._id], actor_name: t.full_name, severity: missing ? 'warn' : 'info', title: `Kunlik hisobot (${fmt(today)})`, body: lines.join(' | '), data: { kind: 'teacher', date: today, groups: stats, pending_excuses: pend } });
    n++;
  }
  return n;
}

/* ---------------- Rahbar ---------------- */
async function ceoReport(today, days, kind) {
  const admins = await User.find({ role: 'admin' }).select('_id').lean(); if (!admins.length) return 0;
  const from = D.addDays(today, -(days - 1));
  const studs = await studentsQ();
  const data = await collect(studs, from, today);
  const groups = new Map((await G.listGroups()).map((g) => [g.name, g]));
  const byGroup = new Map();
  let done = 0, need = 0; const att = { present: 0, late: 0, excused: 0, absent: 0 };
  for (const s of studs) {
    const r = data.get(String(s._id)); const g = s.group_name || 'Guruhsiz';
    const x = byGroup.get(g) || { group: g, students: 0, done: 0, need: 0, came: 0, base: 0, marked: 0, lesson: false };
    x.students++; x.done += r.done; x.need += r.lessonDays || 0; done += r.done; need += r.lessonDays || 0;
    for (const k of Object.keys(att)) att[k] += r.att[k] || 0;
    x.came += attCame(r.att); x.base += attBase(r.att); x.marked += attBase(r.att) + r.att.excused;
    if (kind === 'daily' && D.isLessonDay(groups.get(g) || null, today)) x.lesson = true;
    byGroup.set(g, x);
  }
  const gs = [...byGroup.values()].map((x) => ({ ...x, lesson_pct: pct(x.done, x.need), att_pct: x.base ? pct(x.came, x.base) : null }));
  const noJournal = kind === 'daily' ? gs.filter((x) => x.lesson && !x.marked).map((x) => x.group) : [];
  const since = new Date(from + 'T00:00:00+05:00');
  const ev = await Event.aggregate([{ $match: { createdAt: { $gte: since }, type: { $ne: 'report' } } }, { $group: { _id: { t: '$type', s: '$severity' }, n: { $sum: 1 } } }]);
  const evc = (t) => ev.filter((e) => e._id.t === t).reduce((a, e) => a + e.n, 0);
  const critical = ev.filter((e) => e._id.s === 'critical').reduce((a, e) => a + e.n, 0);
  const [newStudents, frozen] = await Promise.all([User.countDocuments({ role: 'student', createdAt: { $gte: since } }), User.countDocuments({ role: 'student', status: 'frozen' })]);
  const marked = att.present + att.late + att.excused + att.absent;
  const best = [...gs].filter((x) => x.need && x.lesson_pct > 0).sort((a, b) => b.lesson_pct - a.lesson_pct).slice(0, 3);
  const worst = [...gs].filter((x) => x.need && x.lesson_pct < 60 && !best.includes(x)).sort((a, b) => a.lesson_pct - b.lesson_pct).slice(0, 3);
  const parts = [
    `O'quvchilar: ${studs.length}${newStudents ? ` (+${newStudents} yangi)` : ''}${frozen ? `, muzlatilgan ${frozen}` : ''}`,
    `Kunlik dars bajarilishi: ${pct(done, need)}%`,
    marked ? `Davomat: ${attPct(att) === null ? '—' : `${attPct(att)}%`} (kelmadi ${att.absent}, sababli ${att.excused}, kechikdi ${att.late})` : 'Davomat belgilanmagan',
    noJournal.length ? `Jurnal to'ldirilmagan: ${noJournal.join(', ')}` : null,
    critical ? `Jiddiy ogohlantirishlar: ${critical}` : null,
    evc('payment_overdue') ? `To'lovi o'tganlar: ${evc('payment_overdue')}` : null,
    evc('parent_question') ? `Ota-ona savollari: ${evc('parent_question')}` : null,
    kind === 'weekly' && best.length ? `Eng faol: ${best.map((x) => `${x.group} ${x.lesson_pct}%`).join(', ')}` : null,
    kind === 'weekly' && worst.length ? `E'tibor kerak: ${worst.map((x) => `${x.group} ${x.lesson_pct}%`).join(', ')}` : null,
  ].filter(Boolean);
  await emit({ type: 'report', key: `rep:c${kind[0]}:${today}`, to: admins.map((a) => a._id), actor_name: 'Hisobot', severity: noJournal.length || critical ? 'warn' : 'info',
    title: `Rahbar: ${kind === 'weekly' ? 'haftalik' : 'kunlik'} hisobot (${kind === 'weekly' ? `${fmt(from)}–` : ''}${fmt(today)})`, body: parts.join(' · '),
    data: { kind: kind === 'weekly' ? 'ceo_weekly' : 'ceo_daily', from, to: today, students: studs.length, new_students: newStudents, lesson_pct: pct(done, need), att, groups: gs, no_journal: noJournal, critical, payments_overdue: evc('payment_overdue') } });
  return 1;
}

/* ---------------- Ketib qolish xavfi (dushanba 9:00) ---------------- */
async function churnAlerts(today) {
  const list = (await require('../controllers/analyticsController').riskList()).filter((r) => r.level === 'high');
  for (const r of list) {
    await emit({ type: 'risk_churn', key: `risk:churn:${r.id}:${today}`, severity: 'critical', student: r.id, notify: ['teachers'],
      title: `${r.full_name}: ketib qolish xavfi yuqori (${r.score}/100)`, body: r.why.join(' · '), data: { score: r.score, why: r.why } });
  }
  return list.length;
}

/* ---------------- Jadval ---------------- */
const at = (now, h, m) => now.hour > h || (now.hour === h && now.minute >= m);
async function runReports({ now = D.tashkentNow(), only } = {}) {
  if (mongoose.connection.readyState !== 1) return { skipped: 'db' };
  await P.sync();
  const d = now.date, wd = D.weekdayOf(d), lastDay = D.addDays(d, 1).slice(8, 10) === '01';
  const jobs = [
    ['pd', at(now, 20, 30), () => parentDaily(d)],
    ['pw', wd === 7 && at(now, 20, 0), () => parentPeriod(d, 7, 'weekly')],
    ['pm', lastDay && at(now, 20, 45), () => parentPeriod(d, Number(d.slice(8, 10)), 'monthly')],
    ['td', at(now, 21, 5), () => teacherDaily(d)],
    ['cd', at(now, 21, 30), () => ceoReport(d, 1, 'daily')],
    ['cw', wd === 7 && at(now, 21, 30), () => ceoReport(d, 7, 'weekly')],
    ['rk', wd === 1 && at(now, 9, 0), () => churnAlerts(d)],
    ['hd', at(now, 21, 0), () => require('./honors').computeDaily(d)],
    ['hw', wd === 7 && at(now, 21, 0), () => require('./honors').computeWeekly(d)],
    ['hm', lastDay && at(now, 21, 0), () => require('./honors').computeMonthly(d)],
    ['mc', true, () => require('../controllers/billingController').closeMonth()],
  ];
  const out = {};
  for (const [k, due, fn] of jobs) {
    if (only ? !only.includes(k) : !due) continue;
    const ck = k === 'mc' ? `mc:${d.slice(0, 7)}` : `${k}:${d}`; // oy yopilishi: oyda bir marta (server uxlab qolsa ham uyg'onganda)
    if (!(await claim(ck))) continue;
    try { out[k] = await fn(); } catch (e) { console.error('hisobot xatosi', k, e.message); await ReportRun.deleteOne({ key: O.key(ck) }).catch(() => {}); }
  }
  return out;
}

module.exports = { churnAlerts, runReports, parentDaily, parentPeriod, teacherDaily, ceoReport, collect };
