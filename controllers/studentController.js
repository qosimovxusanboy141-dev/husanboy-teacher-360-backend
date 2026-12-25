/**
 * O'quvchi: profil, umumiy progress va umumiy reyting (360 kunlik kurs holatidan — User.course_*).
 * Dars mazmuni ilova ichidagi kursda; progress PUT /api/student/course orqali keladi.
 */
const User = require('../models/User');
const { evaluateSubscription } = require('../middleware/checkSubscription');
const { publicUser, fullUser } = require('./authController');
const { TOTAL_DAYS, levelForDay } = require('../lib/course450');
const { NOT_PAUSED } = require('../lib/pause');
const { publicName, publicPhoto } = require('../lib/publicName');

const coursePercent = (u) => Math.min(100, Math.round(((u.course_days_done || 0) / TOTAL_DAYS) * 100));
const dayOf = (u) => u.course_day || u.current_day || 1;

/** GET /api/student/me — bloklangan o'quvchi ham holatini bilishi kerak */
const getMe = async (req, res) => {
  try {
    await evaluateSubscription(req.user);
    res.status(200).json({ user: await fullUser(req.user) });
  } catch (error) {
    console.error('getMe xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/** GET /api/student/progress */
const getMyProgress = async (req, res) => {
  try {
    const u = req.user;
    res.status(200).json({
      day_number: dayOf(u), total_days: TOTAL_DAYS, level: u.level, level_label: levelForDay(dayOf(u)),
      days_done: u.course_days_done || 0, points: u.course_points || 0, accuracy: u.course_accuracy ?? null,
      course_percent: coursePercent(u),
    });
  } catch (error) {
    console.error('getMyProgress xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/**
 * GET /api/student/leaderboard — ism, guruh, kun, kurs foizi, ball. To'lov holati bu yerda HECH QACHON yo'q.
 * Tartib: kurs foizi, keyin ball, keyin ism.
 */
const getLeaderboard = async (req, res) => {
  try {
    const students = await User.find({ role: 'student', status: NOT_PAUSED }).select('full_name group_name avatar level current_day course_day course_days_done course_points').lean();
    const rows = students
      .map((u) => ({
        id: u._id, full_name: u.full_name, group_name: u.group_name, avatar: u.avatar, level: u.level,
        current_day: dayOf(u), points: u.course_points || 0, course_percent: coursePercent(u),
        is_me: String(u._id) === String(req.user._id),
      }))
      .sort((a, b) => b.course_percent - a.course_percent || b.points - a.points || a.full_name.localeCompare(b.full_name));
    rows.forEach((r, i) => { r.rank = i + 1; r.full_name = publicName(r.full_name, r.is_me); r.avatar = publicPhoto(r.avatar, r.is_me); });
    res.status(200).json({ leaderboard: rows });
  } catch (error) {
    console.error('getLeaderboard xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

module.exports = { getMe, getMyProgress, getLeaderboard };
