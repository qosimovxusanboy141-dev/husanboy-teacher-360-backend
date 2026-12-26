/**
 * Davomat jadvali: hafta va oy ko'rinishi, Excel.
 *  GET /api/journal/table?group=&mode=week|month&date=YYYY-MM-DD   (sana berilmasa — bugun)
 *  GET /api/journal/table.xlsx?group=&date=                        (shu sana turgan oy)
 *
 * Ustoz faqat o'z guruhini ko'radi. Ustunlar: guruhning dars kunlari + jadvaldan tashqari belgilangan kunlar (extra).
 * students — hozir o'qiyotganlar; frozen — muzlatilganlar (foiz va ogohlantirishga kirmaydi);
 * fz[<o'quvchi>] = [[boshi, qaytgan kuni | null], ...] — muzlatilgan kunlar oraliqlari (qaytgan kuni kirmaydi).
 * Belgilar ixcham: m[<o'quvchi>] = [[sana, 'p'|'l'|'a'|'e', {qo'shimcha}?], ...] — telefon xotirasini to'ldirmasligi uchun.
 */
const User = require('../models/User');
const { parentPhones, phonesOf } = require('../lib/contactPhones');
const Attendance = require('../models/Attendance');
const BookScore = require('../models/BookScore');
const D = require('../lib/dayStatus');
const G = require('../lib/groups');
const { countMarks, attPct } = require('../lib/attendance');
const { build } = require('../lib/xlsx');
const { classInfo, lastBooks } = require('./journalController');
const P = require('../lib/pause');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('jadval xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isAdmin = (req) => req.user.role === 'admin';
const L = { present: 'p', late: 'l', absent: 'a', excused: 'e' };
const UZ = { present: 'Keldi', late: 'Kechikdi', absent: 'Kelmadi', excused: 'Sababli' };
const PST = { pending: 'kutilmoqda', confirmed: 'tasdiqladi', denied: 'xabardor emas' };

const min = (...a) => a.reduce((x, y) => (y < x ? y : x));
const max = (...a) => a.reduce((x, y) => (y > x ? y : x));
const monthStart = (d) => `${d.slice(0, 7)}-01`;
function monthEnd(d) { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); }
const weekStart = (d) => D.addDays(d, 1 - D.weekdayOf(d));

/** So'rovdagi guruh (ruxsat bilan). Ro'yxatda yo'q guruh so'ralsa — xato, jimgina boshqasi ochilmaydi. */
async function pickGroup(req) {
  const all = await G.listGroups();
  const mine = isAdmin(req) ? all : all.filter((g) => (req.user.teacher_groups || []).includes(g.name));
  const names = mine.map((g) => g.name), want = typeof req.query.group === 'string' ? req.query.group : '';
  if (want && !names.includes(want)) return { names, denied: true };
  return { names, g: mine.find((x) => x.name === (want || names[0])) || null };
}
const anchor = (req, today) => (D.validDate(req.query.date) ? String(req.query.date) : today);
const SEL = 'full_name uid avatar course_day current_day program kids_start status pause freezes';
const studentsOf = (group, status = P.ACTIVE) => User.find({ role: 'student', group_name: group, status }).select(`${SEL} phone contact_phone parent_contact`).sort({ full_name: 1 }).lean();

/** Ustunlar: dars kunlari va jadvaldan tashqari, lekin belgilangan kunlar */
function columns(g, from, to, marks) {
  const dates = [], extra = [], marked = new Set(marks.map((a) => a.date));
  for (let d = from; d <= to; d = D.addDays(d, 1)) {
    const lesson = D.isLessonDay(g, d);
    if (lesson || marked.has(d)) dates.push(d);
    if (!lesson && marked.has(d)) extra.push(d);
  }
  return { dates, extra };
}

async function monthBooks(ids, from, to) {
  const rows = await BookScore.aggregate([{ $match: { user: { $in: ids }, date: { $gte: from, $lte: to }, total: { $gt: 0 } } }, { $group: { _id: '$user', c: { $sum: '$correct' }, t: { $sum: '$total' } } }]);
  return new Map(rows.map((r) => [String(r._id), Math.round((r.c / r.t) * 100)]));
}

const table = wrap(async (req, res) => {
  const { names, g, denied } = await pickGroup(req);
  if (denied) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  if (!g) return res.status(200).json({ groups: [], students: [], dates: [], extra: [], m: {} });
  const today = D.tashkentNow().date, date = anchor(req, today), mode = req.query.mode === 'month' ? 'month' : 'week';
  const mFrom = monthStart(date), mTo = monthEnd(date);
  const from = mode === 'month' ? mFrom : weekStart(date), to = mode === 'month' ? mTo : D.addDays(weekStart(date), 6);
  const [students, frozen] = await Promise.all([studentsOf(g.name), studentsOf(g.name, 'frozen')]), ids = [...students, ...frozen].map((s) => s._id);
  // oylik foiz va «xavfli» belgisi uchun ko'rinishdan kengroq olinadi
  const att = await Attendance.find({ user: { $in: ids }, date: { $gte: min(from, mFrom, D.addDays(min(to, today), -21)), $lte: max(to, mTo) } }).sort({ date: 1 }).lean();
  const [info, last, books] = await Promise.all([classInfo(students), lastBooks(ids), monthBooks(ids, mFrom, mTo)]);
  const m = {};
  for (const a of att) {
    const x = {};
    for (const k of ['late_min', 'participation']) if (a[k] !== null && a[k] !== undefined) x[k] = a[k];
    for (const k of ['reason', 'parent_state', 'note']) if (a[k]) x[k] = a[k];
    if (a.ask_state && a.status === 'absent') { x.ask_state = a.ask_state; x.ask_reason = a.ask_reason; }
    const row = [a.date, L[a.status]]; if (Object.keys(x).length) row.push(x);
    (m[String(a.user)] ||= []).push(row);
  }
  const lo = min(from, mFrom), hi = max(to, mTo), fz = {};
  for (const s of [...students, ...frozen]) { const r = P.ranges(s).filter(([a, b]) => a <= hi && (b === null || b > lo)); if (r.length) fz[String(s._id)] = r; }
  const parents = await parentPhones(ids);
  const one = (s) => ({ ...phonesOf(s, parents), id: String(s._id), uid: s.uid || null, full_name: s.full_name, avatar: s.avatar || '', book: last.get(String(s._id)) || null, book_month: books.get(String(s._id)) ?? null });
  res.status(200).json({
    groups: names, group: g.name, today, date, mode, month: date.slice(0, 7), from, to, lesson_days: D.cleanLessonDays(g.lesson_days) || D.DEFAULT_LESSON_DAYS, ...columns(g, from, to, att.filter((a) => a.date >= from && a.date <= to)),
    min_edit: isAdmin(req) ? null : D.addDays(today, -7), ...info, m,
    students: students.map(one), frozen: frozen.map((s) => ({ ...one(s), pause: P.view(s) })), fz,
  });
});

const tableXlsx = wrap(async (req, res) => {
  const { g, denied } = await pickGroup(req);
  if (denied || !g) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  const date = anchor(req, D.tashkentNow().date), from = monthStart(date), to = monthEnd(date);
  const [active, off] = await Promise.all([studentsOf(g.name), studentsOf(g.name, { $in: P.PAUSED })]);
  const att = await Attendance.find({ user: { $in: [...active, ...off].map((s) => s._id) }, date: { $gte: from, $lte: to } }).sort({ date: 1 }).lean();
  // Muzlatilganlar ro'yxat oxirida; arxivdagilardan shu oyda belgisi borlari qoladi — o'tgan oylar hisobi o'zgarmasin
  const has = new Set(att.map((a) => String(a.user)));
  const students = [...active, ...off.filter((s) => s.status === 'frozen'), ...off.filter((s) => s.status === 'archived' && has.has(String(s._id)))], ids = students.map((s) => s._id);
  const tail = (s) => (s.status === 'frozen' ? ' (muzlatilgan)' : s.status === 'archived' ? ' (arxivda)' : '');
  const fz = new Map(students.map((s) => [String(s._id), P.ranges(s)]));
  const books = await monthBooks(ids, from, to);
  const { dates } = columns(g, from, to, att);
  const by = new Map(att.map((a) => [`${a.user}|${a.date}`, a])), nm = new Map(students.map((s) => [String(s._id), s.full_name]));
  const dm = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
  const cell = (a) => (!a ? null : a.status === 'present' ? { v: '+', s: 'ok' } : a.status === 'late' ? { v: a.late_min ? `K ${a.late_min}` : 'K', s: 'late' } : a.status === 'absent' ? { v: '–', s: 'bad' } : { v: 'S', s: 'exc' });
  const mid = (v) => ({ v, s: 'mid' }), ice = (s, d) => (P.inRanges(fz.get(String(s._id)), d) ? { v: 'M', s: 'ice' } : null);
  const rows = students.map((s, i) => {
    const c = countMarks(att.filter((a) => String(a.user) === String(s._id)));
    return [i + 1, s.full_name + tail(s), s.uid || null, ...dates.map((d) => cell(by.get(`${s._id}|${d}`)) || ice(s, d)), mid(c.present), mid(c.late), mid(c.absent), mid(c.excused), mid(attPct(c)), mid(books.get(String(s._id)) ?? null)];
  });
  const notes = att.filter((a) => a.status !== 'present' || a.note || a.reason || (a.participation ?? null) !== null);
  const buf = build([
    { name: `${g.name} ${date.slice(5, 7)}.${date.slice(0, 4)}`, freezeCols: 2, widths: [5, 30, 10, ...dates.map(() => 7), 9, 10, 9, 9, 12, 10],
      rows: [['№', "O'quvchi", 'ID', ...dates.map(dm), 'Keldi', 'Kechikdi', 'Kelmadi', 'Sababli', 'Davomat %', 'Kitob %'], ...rows, [],
        [null, "+ keldi, K kechikdi (yonida daqiqasi), – kelmadi, S sababli, M muzlatilgan"], [null, "Foiz: keldi va kechikdi kelgan deb olinadi, sababli va muzlatilgan kunlar hisobga kirmaydi"]] },
    { name: 'Izohlar', widths: [12, 30, 12, 12, 26, 18, 10, 40],
      rows: [['Sana', "O'quvchi", 'Holat', 'Kechikish', 'Sabab', 'Ota-ona javobi', 'Faollik', 'Ustoz izohi'],
        ...notes.map((a) => [`${dm(a.date)}.${a.date.slice(0, 4)}`, nm.get(String(a.user)) || '', UZ[a.status], a.late_min, a.reason, PST[a.parent_state] || '', a.participation, a.note])] },
  ]);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="davomat_${date.slice(0, 7)}.xlsx"`);
  res.send(buf);
});

module.exports = { table, tableXlsx, weekStart, monthStart, monthEnd, columns };
