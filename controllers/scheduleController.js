/**
 * Kurs jadvali (360 kun, A1–B2) va naqd to'lovlar jadvali — ilovaning doimiy qismi.
 *  - GET /api/student/schedule : o'quvchi uchun kurs jadvali (to'lov ma'lumoti YO'Q)
 *  - GET /api/admin/schedule   : o'qituvchi uchun xuddi shu jadval + har kunda nechta o'quvchi turgani
 *  - GET /api/admin/payments   : faqat o'qituvchi: naqd to'lovlar jadvali
 */
const User = require('../models/User');
const C = require('../lib/course450');
const { NOT_PAUSED } = require('../lib/pause');

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { console.error('scheduleController xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

function buildSchedule() {
  const days = C.DAYS.map((x) => {
    const i = C.describeDay(x.d);
    return {
      day: x.d, level: C.LEVEL_ID[x.l], level_label: x.l, type: i.type, week: x.w, week_title: x.wt,
      title: i.title, book: null, book_ref: i.book_ref, grammar: x.g, vocab: x.v, reading: x.r, listening: x.a, writing: x.x,
      words: 0, ready: true,
    };
  });
  const levels = C.LEVELS.map((l) => {
    const { from, to } = C.LEVEL_RANGES[l];
    const slice = days.slice(from - 1, to);
    return {
      level: C.LEVEL_ID[l], label: l, from, to, total: slice.length,
      lessons: slice.filter((x) => x.type === 'regular').length,
      mini: slice.filter((x) => x.type === 'mini_check').length,
      mid: 0,
      final: slice.filter((x) => x.type === 'final_exam').length,
      book: null,
    };
  });
  return { total_days: C.TOTAL_DAYS, levels, days };
}

const studentSchedule = wrap(async (req, res) => {
  const s = buildSchedule();
  res.status(200).json({ ...s, current_day: C.studentDay(req.user) || C.TOTAL_DAYS });
});

const adminSchedule = wrap(async (req, res) => {
  const s = buildSchedule();
  const students = await User.find({ role: 'student', status: NOT_PAUSED }).select('current_day course_day').lean();
  const count = new Map();
  for (const u of students) { const d = C.studentDay(u); if (d) count.set(d, (count.get(d) || 0) + 1); }
  for (const d of s.days) d.students_here = count.get(d.day) || 0;
  res.status(200).json(s);
});

module.exports = { studentSchedule, adminSchedule, buildSchedule };

