/**
 * O'quvchi pasporti (PDF, A4): o'quvchining butun o'qish yo'li bitta varaqda.
 *  GET /api/passport/:id  — rahbar, guruh ustozi, ota-onasi yoki o'quvchining o'zi
 */
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const BookScore = require('../models/BookScore');
const DayScore = require('../models/DayScore');
const D = require('../lib/dayStatus');
const { collect } = require('../lib/reports');
const { canManageStudent } = require('../middleware/auth');

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const C = { ink: rgb(0.043, 0.165, 0.29), mu: rgb(0.357, 0.42, 0.522), line: rgb(0.863, 0.89, 0.933), g: rgb(0.082, 0.502, 0.239), gl: rgb(0.906, 0.965, 0.925), bad: rgb(0.745, 0.071, 0.235), warn: rgb(0.631, 0.384, 0.027), bg: rgb(0.969, 0.976, 0.988), w: rgb(1, 1, 1) };
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
// Standart PDF shrifti (WinAnsi) uchun: o'zbekcha belgilarni mos belgilarga almashtiramiz
const T = (s) => String(s ?? '').replace(/[ʻʼ`´]/g, (c) => (c === 'ʼ' ? '’' : '‘')).replace(/[^\x20-\x7E\u00A0-\u00FF‘’“”–—…•«»]/g, '?');
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const { attPct } = require('../lib/attendance');
const fmtD = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

async function data(stu) {
  const today = D.tashkentNow().date;
  const att = await Attendance.find({ user: stu._id }).select('date status late_min participation note').sort({ date: 1 }).lean();
  let joined = stu.createdAt ? D.tashkentNow(new Date(stu.createdAt)).date : D.addDays(today, -30);
  if (att.length && att[0].date < joined) joined = att[0].date;
  const r = (await collect([stu], joined, today)).get(String(stu._id));
  const months = new Map();
  for (const a of att) { const k = a.date.slice(0, 7); const m = months.get(k) || { present: 0, late: 0, excused: 0, absent: 0 }; m[a.status]++; months.set(k, m); }
  const books = await BookScore.find({ user: stu._id }).lean();
  const byLevel = {}; for (const b of books) { const x = byLevel[b.level] || { c: 0, t: 0, n: 0 }; x.c += b.correct; x.t += b.total; x.n++; byLevel[b.level] = x; }
  const scores = await DayScore.find({ user: stu._id }).select('score date').sort({ date: 1 }).lean();
  const best = scores.length ? Math.max(...scores.map((s) => s.score)) : null;
  const notes = att.filter((a) => a.note).slice(-4).reverse();
  const parts = att.map((a) => a.participation).filter((p) => p !== null && p !== undefined);
  const teachers = await User.find({ role: 'teacher', teacher_groups: stu.group_name }).select('full_name').lean();
  const exams = (await require('../models/Exam').find({ 'attempts.user': stu._id }).select('title attempts.user attempts.pct attempts.passed attempts.finished').sort({ createdAt: -1 }).limit(4).lean())
    .map((e) => { const a = e.attempts.find((x) => String(x.user) === String(stu._id)); return a && a.finished ? { title: e.title, pct: a.pct, passed: a.passed, date: D.tashkentNow(new Date(a.finished)).date } : null; }).filter(Boolean);
  return { today, joined, r, months: [...months.entries()].slice(-6), byLevel, scoresN: scores.length, best, notes, part: parts.length ? Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 10) / 10 : null, teachers: teachers.map((t) => t.full_name), exams };
}

async function render(stu, x) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(T(`O'quvchi pasporti — ${stu.full_name}`)); pdf.setAuthor('Qosimov Husanboy Madaminjon o‘g‘li'); pdf.setCreator('Husanboy Teacher');
  const page = pdf.addPage([595.28, 841.89]); const { width: W, height: H } = page.getSize();
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const txt = (s, X, Y, o = {}) => page.drawText(T(s), { x: X, y: Y, size: o.size || 10, font: o.bold ? fb : f, color: o.color || C.ink });
  const tw = (s, size, bold) => (bold ? fb : f).widthOfTextAtSize(T(s), size);
  const box = (X, Y, w, h, color, border) => page.drawRectangle({ x: X, y: Y, width: w, height: h, color, borderColor: border, borderWidth: border ? 0.8 : 0 });
  const M = 40;
  // sarlavha
  box(0, H - 120, W, 120, C.g);
  txt("O'QUVCHI PASPORTI", M, H - 48, { size: 11, bold: true, color: rgb(0.82, 0.95, 0.86) });
  const name = stu.full_name.length > 30 ? stu.full_name.slice(0, 30) + '…' : stu.full_name;
  txt(name, M, H - 80, { size: 26, bold: true, color: C.w });
  const lvl = stu.program === 'kids' ? 'Bolalar kursi' : `${['A1', 'A2', 'B1', 'B2'][Math.min(3, Math.floor(((stu.current_day || 1) - 1) / 90))]} daraja`;
  txt(`${stu.group_name || 'Guruhsiz'}  •  ${lvl}  •  ${stu.program === 'kids' ? 200 : 360} kunlik kurs`, M, H - 102, { size: 11, color: rgb(0.88, 0.97, 0.91) });
  const full = await require('../lib/platform').brandName(), brand = full.length > 26 ? full.slice(0, 26) + '…' : full; txt(brand, W - M - tw(brand, 12, true), H - 48, { size: 12, bold: true, color: C.w });
  // ma'lumotlar qatori
  let y = H - 150;
  const info = [['Boshlagan sana', fmtD(x.joined)], ['Kurs kuni', String(stu.current_day || 1)], ['Ustoz', x.teachers.join(', ') || '—'], ['Pasport sanasi', fmtD(x.today)]];
  const cw = (W - 2 * M) / 4;
  info.forEach(([k, v], i) => { txt(k, M + i * cw, y, { size: 8.5, color: C.mu }); txt(v.length > 22 ? v.slice(0, 22) + '…' : v, M + i * cw, y - 14, { size: 11, bold: true }); });
  // ko'rsatkichlar
  y -= 50;
  const a = x.r.att;
  const kpis = [['Davomat', attPct(a), '%'], ['Kunlik dars', pct(x.r.done, x.r.lessonDays), '%'], ["O'rtacha ball", x.r.score, ''], ['Kitob mashqlari', x.r.book ? x.r.book.pct : null, '%']];
  const kw = (W - 2 * M - 3 * 10) / 4;
  kpis.forEach(([k, v, u], i) => {
    const X = M + i * (kw + 10); box(X, y - 62, kw, 66, C.bg, C.line);
    const col = v === null ? C.mu : v >= 80 ? C.g : v >= 60 ? C.warn : C.bad;
    const s = v === null ? '—' : `${v}${u}`; txt(s, X + 12, y - 30, { size: 24, bold: true, color: col }); txt(k, X + 12, y - 50, { size: 9, color: C.mu });
  });
  // kurs yo'li
  y -= 95;
  txt("Kurs yo'li", M, y, { size: 13, bold: true });
  const total = stu.program === 'kids' ? 200 : 360, day = Math.min(total, stu.current_day || 1);
  box(M, y - 22, W - 2 * M, 10, C.line); box(M, y - 22, Math.max(4, (W - 2 * M) * (day / total)), 10, C.g);
  if (stu.program !== 'kids') ['A1', 'A2', 'B1', 'B2'].forEach((l, i) => { const X = M + ((W - 2 * M) / 4) * i; txt(l, X + 2, y - 36, { size: 8.5, bold: true, color: day > i * 90 ? C.g : C.mu }); });
  txt(`${day} / ${total} kun  •  bajarilgan kunlar: ${x.r.done}  •  eng yuqori ball: ${x.best ?? '—'}  •  faollik: ${x.part !== null ? `${x.part}/5` : '—'}`, M, y - 52, { size: 9.5, color: C.mu });
  // oylik davomat
  y -= 80;
  txt('Davomat (oylar bo‘yicha)', M, y, { size: 13, bold: true });
  y -= 20;
  const cols = [['Oy', M], ['Keldi', M + 150], ['Kechikdi', M + 220], ['Sababli', M + 300], ['Kelmadi', M + 375], ['Foiz', M + 450]];
  box(M, y - 6, W - 2 * M, 20, C.gl); cols.forEach(([h, X]) => txt(h, X + 6, y, { size: 9, bold: true, color: C.g }));
  if (!x.months.length) { y -= 22; txt("Hali davomat yozuvi yo'q.", M + 6, y, { size: 9.5, color: C.mu }); }
  for (const [k, m] of x.months) {
    y -= 20; const p = attPct(m);
    const v = [`${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`, m.present, m.late, m.excused, m.absent, p === null ? '—' : `${p}%`];
    cols.forEach(([, X], i) => txt(String(v[i]), X + 6, y, { size: 9.5, color: i === 4 && m.absent ? C.bad : C.ink }));
    page.drawLine({ start: { x: M, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 0.5, color: C.line });
  }
  // kitob mashqlari
  y -= 36;
  txt('Kitob mashqlari (darslikdagi natijalar)', M, y, { size: 13, bold: true }); y -= 22;
  const lv = Object.entries(x.byLevel);
  if (!lv.length) txt('Hali baholanmagan.', M + 6, y, { size: 9.5, color: C.mu });
  lv.forEach(([l, b], i) => {
    const X = M + i * ((W - 2 * M) / 4); const p = pct(b.c, b.t);
    txt(l, X, y, { size: 11, bold: true }); txt(`${b.c}/${b.t}  (${p}%)`, X + 26, y, { size: 10, color: p >= 80 ? C.g : p >= 60 ? C.warn : C.bad });
    txt(`${b.n} ta dars`, X + 26, y - 13, { size: 8.5, color: C.mu });
  });
  if (x.r.weak.length) { y -= 32; txt(`Takrorlash kerak: ${x.r.weak.join(', ')}`, M, y, { size: 9.5, color: C.warn }); }
  // nazorat imtihonlari
  if (x.exams.length) {
    y -= 36; txt('Nazorat imtihonlari', M, y, { size: 13, bold: true });
    for (const e of x.exams) { y -= 18; txt(`${fmtD(e.date)}  ${e.title.length > 60 ? e.title.slice(0, 60) + '…' : e.title}`, M + 6, y, { size: 9.5 }); const s = `${e.pct}%  ${e.passed ? "o'tdi" : "o'tmadi"}`; txt(s, W - M - tw(s, 9.5, true), y, { size: 9.5, bold: true, color: e.passed ? C.g : C.bad }); }
  }
  // ustoz izohlari
  y -= 36;
  txt('Ustoz izohlari', M, y, { size: 13, bold: true });
  if (!x.notes.length) { y -= 18; txt("Hali izoh yo'q.", M + 6, y, { size: 9.5, color: C.mu }); }
  for (const n of x.notes) { y -= 18; const s = `${fmtD(n.date)} — ${n.note}`; txt(s.length > 100 ? s.slice(0, 100) + '…' : s, M + 6, y, { size: 9.5 }); }
  // pastki qism
  page.drawLine({ start: { x: M, y: 62 }, end: { x: W - M, y: 62 }, thickness: 0.6, color: C.line });
  txt('Muallif: Qosimov Husanboy Madaminjon o‘g‘li  •  Telegram @Qosimov_Xusanboy  •  +998 88 997 77 46', M, 46, { size: 8, color: C.mu });
  txt('© Husanboy Teacher. Ruxsatsiz nusxa ko‘chirish va tarqatish taqiqlanadi. Ma’lumotlar ilova bazasidan avtomatik olingan.', M, 33, { size: 8, color: C.mu });
  return Buffer.from(await pdf.save());
}

const passport = async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "O'quvchi topilmadi" });
    const stu = await User.findOne({ _id: req.params.id, role: 'student' }).select('full_name group_name current_day program createdAt').lean();
    if (!stu) return res.status(404).json({ message: "O'quvchi topilmadi" });
    const me = req.user, mine = String(me._id) === String(stu._id);
    const parent = me.role === 'parent' && (me.children || []).some((c) => String(c) === String(stu._id));
    if (!mine && !parent && !canManageStudent(me, stu)) return res.status(403).json({ message: "Ruxsat yo'q" });
    const buf = await render(stu, await data(stu));
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'attachment; filename="pasport.pdf"');
    res.send(buf);
  } catch (e) { console.error('pasport xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

module.exports = { passport };
