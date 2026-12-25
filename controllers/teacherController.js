/**
 * O'qituvchi uchun: "bugungi mavzu" paneli (o'quvchilar qaysi kunda, kitobning qaysi joyida).
 */
const User = require('../models/User');
const C = require('../lib/course450');
const { NOT_PAUSED } = require('../lib/pause');

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { console.error('teacherController xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

/**
 * GET /api/admin/today[?group=1-guruh]
 * Faol o'quvchilar joriy kuni bo'yicha guruhlanadi. Har guruh uchun: kun, daraja, dars turi, mavzu,
 * kitobdagi joyi ("Key Words ..., 12-bet"), grammatika mavzusi va o'quvchilar ro'yxati.
 */
const todayPanel = wrap(async (req, res) => {
  const filter = { role: 'student', status: NOT_PAUSED };
  if (req.query.group) filter.group_name = String(req.query.group);
  const students = await User.find(filter).select('full_name group_name current_day course_day status').sort({ full_name: 1 }).lean();
  const groups = new Map();
  let finished = 0;
  for (const s of students) {
    const day = C.studentDay(s);
    if (!day) { finished++; continue; }
    const key = `${s.group_name || ''}|${day}`;
    if (!groups.has(key)) {
      const i = C.describeDay(day);
      groups.set(key, {
        group_name: s.group_name || null, day, level: C.LEVEL_ID[i.level], level_label: i.level, lesson_type: i.type,
        unit_title: i.week_title, book_ref: i.book_ref ? { label: i.book_ref.replace('Kitob: ', '') } : null, book_id: null,
        grammar: i.grammar ? { title: i.grammar } : null, vocab: i.vocab, reading: i.reading, listening: i.listening,
        students: [],
      });
    }
    groups.get(key).students.push({ id: s._id, full_name: s.full_name, blocked: s.status === 'blocked', retry: false, retry_passes: 0, last_percent: null, needs_teacher: false });
  }
  const list = [...groups.values()].sort((a, b) => (a.group_name || '').localeCompare(b.group_name || '') || a.day - b.day);
  const levelCounts = C.LEVELS.map((l) => ({
    level: C.LEVEL_ID[l], label: l, ...C.LEVEL_RANGES[l],
    students: list.filter((g) => g.level_label === l).reduce((n, g) => n + g.students.length, 0),
  }));
  res.status(200).json({ groups: list, levels: levelCounts, finished });
});

module.exports = { todayPanel };
