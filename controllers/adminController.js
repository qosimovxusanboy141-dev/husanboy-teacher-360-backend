const mongoose = require('mongoose');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const HomeworkSubmission = require('../models/HomeworkSubmission');
const Homework = require('../models/Homework');
const { publicUser, GROUPS } = require('./authController');
const { emit } = require('../lib/events');
const KidsState = require('../models/KidsState');
const { kidsSummary } = require('../lib/kidsMerge');
const CourseState = require('../models/CourseState');
const { summarize, levelForCourseDay, mockSummary } = require('../lib/courseMerge');
const { topicTitle } = require('../lib/course450');
const withTitles = (m) => ({ ...m, weak_topics: m.weak_topics.map((w) => ({ ...w, title: topicTitle(w.topic) })) });
const { TOTAL_DAYS: COURSE_DAYS } = require('../lib/course450');
const { levelForDay: courseLevel } = require('../lib/course450');
const DayScore = require('../models/DayScore');
const P = require('../lib/pause');
const { iso } = require('../lib/dayStatus');

/** :id parametri Mongo _id yoki eski Supabase uuid (legacy_id) bo'lishi mumkin — ilova ikkinchisini biladi. */
async function findStudent(idParam) {
  if (mongoose.isValidObjectId(idParam)) {
    const byId = await User.findById(idParam);
    if (byId) return byId;
  }
  return User.findOne({ legacy_id: idParam });
}

/** Kursdagi kunni serverda belgilaydi (360 kunlik tizim). Telefon internet bilan ochilganda qabul qiladi. */
async function applyCourseDay(student, day) {
  const cur = await CourseState.findOne({ user: student._id }).lean();
  const state = { cv: 360, ...((cur && cur.state) || {}), u: day - 1 };
  const sum = summarize(state);
  const override = { day, id: String(Date.now()), at: new Date() };
  await CourseState.updateOne({ user: student._id }, { $set: { state, ...sum, override } }, { upsert: true });
  return { course_day: day, current_day: day, level: levelForCourseDay(day), placement_pending: false, last_active_at: new Date() };
}

/** GET /api/admin/students?group=1-guruh */
const listStudents = async (req, res) => {
  try {
    const filter = { role: 'student', status: { $ne: 'archived' } }; // arxivdagilar: GET /api/pause
    if (req.query.group) filter.group_name = String(req.query.group);
    const students = await User.find(filter).select('-password_hash').sort({ full_name: 1 });
    const kidsIds = students.filter((u) => u.program === 'kids').map((u) => u._id);
    const kidsMap = new Map((kidsIds.length ? await KidsState.find({ user: { $in: kidsIds } }).select('user done day updatedAt').lean() : []).map((k) => [String(k.user), k]));
    res.status(200).json({
      students: students.map((u) => {
        const day = u.course_day > 0 ? u.course_day : u.current_day || 1;
        return {
          ...publicUser(u), course_day: u.course_day || 0, course_days_done: u.course_days_done || 0,
          course_points: u.course_points || 0, course_accuracy: u.course_accuracy ?? null,
          course_last_date: iso(u.course_last_date), level_label: courseLevel(day),
          kids: u.program === 'kids' ? (({ done = 0, day = u.kids_start || 1, updatedAt = null } = kidsMap.get(String(u._id)) || {}) => ({ done, day, synced_at: updatedAt, percent: Math.round((done / 200) * 100) }))() : null,
          course_percent: Math.round(((u.course_days_done || 0) / COURSE_DAYS) * 100),
        };
      }),
    });
  } catch (error) {
    console.error('listStudents xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/**
 * POST /students/:id/unblock — blokdan chiqarish faqat muddat (yoki muhlat) hali tugamagan bo'lsa.
 * Muddat tugagan bo'lsa: «To'lovlar» bo'limida to'lov yoki muhlat kiritiladi (o'zi ochadi).
 */
const unblockStudent = async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student) return res.status(404).json({ message: "O'quvchi topilmadi" });
    if (P.isPaused(student)) return res.status(409).json({ message: student.status === 'frozen' ? "O'quvchi muzlatilgan. «Qaytdi» tugmasini bosing." : "O'quvchi arxivda. Arxivdan qaytaring." });
    const { accessEnd, graceEnd } = require('../lib/subscription');
    const end = accessEnd(student);
    if (!end || graceEnd(end, student) < new Date()) return res.status(409).json({ message: "Muddat tugagan. «To'lovlar» bo'limida to'lov yoki muhlat kiriting — o'quvchi o'zi ochiladi." });
    student.status = 'active';
    await student.save();
    res.status(200).json({ message: 'Blokdan chiqarildi', student: publicUser(student) });
  } catch (error) {
    console.error('unblockStudent xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};



/** GET /api/admin/students/:id */
const getStudentDetails = async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student) return res.status(404).json({ message: "O'quvchi topilmadi" });
    const scores = await DayScore.find({ user: student._id }).sort({ date: -1 }).limit(20).lean();
    res.status(200).json({ student: publicUser(student), payments: student.payments, recent_scores: scores });
  } catch (error) {
    console.error('getStudentDetails xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/** DELETE /api/admin/students/:id — butunlay o'chirish (to'lovlari ham ketadi). Ketgan o'quvchi uchun odatda arxiv ishlatiladi. */
const deleteStudent = async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student) return res.status(200).json({ message: "O'quvchi allaqachon o'chirilgan" });
    if (student.role !== 'student') return res.status(400).json({ message: "Adminni bu yerdan o'chirib bo'lmaydi" });
    await require('./accountController').purgeUser(student);
    res.status(200).json({ message: "O'quvchi o'chirildi" });
  } catch (error) {
    console.error('deleteStudent xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/**
 * GET /api/admin/students/:id/card — o'quvchi kartochkasi: to'lov, davomat, o'zlashtirish, test va mashq natijalari bitta joyda.
 */
const studentCard = async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student || student.role !== 'student') return res.status(404).json({ message: "O'quvchi topilmadi" });
    const uid = student._id;

    const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    const [attRows, scores, hwSubs] = await Promise.all([
      Attendance.find({ user: uid, date: { $gte: since } }).sort({ date: -1 }).lean(),
      DayScore.find({ user: uid }).sort({ date: -1 }).limit(30).lean(),
      HomeworkSubmission.find({ user: uid }).lean(),
    ]);
    const hws = await Homework.find({ _id: { $in: hwSubs.map((h) => h.homework) } }).select('title').lean();
    const hwTitle = new Map(hws.map((h) => [String(h._id), h.title]));

    const cs = await CourseState.findOne({ user: student._id }).select('course_day days_done points accuracy week_points last_study_date state updatedAt override').lean();
    const csDays = cs && cs.state && cs.state.d ? Object.entries(cs.state.d).filter(([, v]) => v && v.c).map(([k, v]) => ({ day: Number(k) + 1, test: v.t == null ? null : v.t })).sort((x, y) => y.day - x.day).slice(0, 30) : [];
    const course = cs ? { course_day: cs.course_day, days_done: cs.days_done, points: cs.points, accuracy: cs.accuracy, week_points: cs.week_points, last_study_date: iso(cs.last_study_date), synced_at: cs.updatedAt, recent_days: csDays, override_pending: !!cs.override, mock: withTitles(mockSummary(cs.state)) } : null;
    const ks = student.program === 'kids' ? await KidsState.findOne({ user: student._id }).select('done day updatedAt').lean() : null;
    const kids = student.program === 'kids' ? { done: ks ? ks.done : 0, day: ks ? ks.day : student.kids_start || 1, start: student.kids_start || 1, synced_at: ks ? ks.updatedAt : null } : null;
    res.status(200).json({
      course,
      kids,
      student: publicUser(student),
      pauses: (student.freezes || []).filter((f) => f.start && f.end > f.start).slice(-10).reverse().map((f) => ({ start: f.start, end: f.end, days: f.days, reason: f.reason, counted: !!f.counted, archived: !!f.archived })),
      payments: student.payments,
      attendance: {
        present: attRows.filter((a) => a.status === 'present').length,
        absent: attRows.filter((a) => a.status === 'absent').length,
        late: attRows.filter((a) => a.status === 'late').length,
        excused: attRows.filter((a) => a.status === 'excused').length,
        days: attRows.map((a) => ({ date: a.date, status: a.status })),
      },
      day_scores: scores.map((s) => ({ date: s.date, day: s.day, score: s.score, acc: s.acc, on_time: s.on_time })),
      homework: hwSubs.map((h) => ({ title: hwTitle.get(String(h.homework)) || '—', submitted: h.submitted, on_time: h.on_time, image_url: h.image_url, at: h.submitted_at })),
    });
  } catch (error) {
    console.error('studentCard xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};


/**
 * POST /api/admin/students/:id/set-day  { day }
 * O'qituvchi o'quvchining kursdagi kunini qo'lda belgilaydi (masalan eski tizimdan ko'chgan yoki sinfda boshqa joyga o'tgan bola uchun).
 * 1..TOTAL_DAYS (TOTAL_DAYS+1 = kurs tugagan). Daraja kundan hisoblanadi; joriy kunning yarim qolgan mashqlari tozalanadi.
 */
const setStudentDay = async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student || student.role !== 'student') return res.status(404).json({ message: "O'quvchi topilmadi" });
    const day = Number(req.body?.day);
    if (!Number.isInteger(day) || day < 1 || day > COURSE_DAYS) return res.status(400).json({ message: `Kun 1 dan ${COURSE_DAYS} gacha butun son bo'lishi kerak` });
    await User.updateOne({ _id: student._id }, { $set: await applyCourseDay(student, day) });
    res.status(200).json({ message: `Kun ${day} ga o'rnatildi. O'quvchi ilovani internet bilan ochganda qabul qiladi.`, student: publicUser(await User.findById(student._id)) });
  } catch (error) {
    console.error('setStudentDay xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/**
 * POST /api/admin/students/:id/placement  { group_name?, day?, confirm? }
 * Yangi o'quvchini joylash: guruh belgilash ('' = guruhsiz) va/yoki boshlang'ich kunni o'zgartirish; tasdiqlangach belgi olinadi.
 */
const placeStudent = async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student || student.role !== 'student') return res.status(404).json({ message: "O'quvchi topilmadi" });
    const set = { placement_pending: false };
    if (req.body?.phone !== undefined) {
      const p = req.body.phone ? User.normPhone(req.body.phone) : null;
      if (req.body.phone && !p) return res.status(400).json({ message: "Telefon raqam noto'g'ri" });
      if (p && (await User.exists({ phone: p, _id: { $ne: student._id } }))) return res.status(409).json({ message: 'Bu telefon boshqa o\'quvchiga biriktirilgan' });
      if (p) set.phone = p; else await User.updateOne({ _id: student._id }, { $unset: { phone: 1 } });
    }
    if (req.body?.group_name !== undefined) {
      const g = String(req.body.group_name || '').trim();
      if (g && !(await require('../lib/groups').isValidGroup(g))) return res.status(400).json({ message: "Guruh noto'g'ri" });
      set.group_name = g || null;
    }
    // Dastur almashtirish: A1–B2 (main) yoki Kids 200 kun (kids) + Kids boshlanish kuni
    const program = req.body?.program;
    if (program !== undefined) {
      if (!['main', 'kids'].includes(program)) return res.status(400).json({ message: "Dastur noto'g'ri" });
      set.program = program;
    }
    const kd = req.body?.kids_day;
    if (kd !== undefined && kd !== null && kd !== '') {
      const k = Number(kd);
      if (!Number.isInteger(k) || k < 1 || k > 200) return res.status(400).json({ message: "Kids kuni 1 dan 200 gacha bo'lishi kerak" });
      set.kids_start = k;
    }
    const day = req.body?.day;
    if (day !== undefined && day !== null && day !== '') {
      const d = Number(day);
      if (!Number.isInteger(d) || d < 1 || d > COURSE_DAYS) return res.status(400).json({ message: `Kun 1 dan ${COURSE_DAYS} gacha bo'lishi kerak` });
      Object.assign(set, await applyCourseDay(student, d));
    }
    await User.updateOne({ _id: student._id }, { $set: set });
    if (set.kids_start) {
      const ks = await KidsState.findOne({ user: student._id }).select('data').lean();
      if (ks) { let st = {}; try { st = JSON.parse(ks.data || '{}'); } catch (e) { st = {}; } await KidsState.updateOne({ _id: ks._id }, { $set: { day: kidsSummary(st, set.kids_start).day } }); }
    }
    res.status(200).json({ message: "O'quvchi joylandi", student: publicUser(await User.findById(student._id)) });
  } catch (error) {
    console.error('placeStudent xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};


/**
 * POST /api/admin/bonus-ball  { student_id?: string, group_name?: string, delta: number, reason?: string }
 * O'qituvchi bitta o'quvchiga yoki butun guruhga bonus ball qo'shadi (+) yoki olib tashlaydi (-).
 */
const adjustBonusBall = async (req, res) => {
  try {
    const delta = Math.round(Number(req.body?.delta));
    if (!Number.isFinite(delta) || delta === 0 || delta < -500 || delta > 500) {
      return res.status(400).json({ message: 'Ball o‘zgarishi -500 dan +500 gacha (0 dan farqli) bo‘lishi kerak' });
    }
    const studentId = String(req.body?.student_id || '').trim();
    const groupName = String(req.body?.group_name || '').trim();
    if (!studentId && !groupName) {
      return res.status(400).json({ message: 'O‘quvchi yoki guruh tanlanishi kerak' });
    }

    let targets = [];
    if (studentId) {
      const s = await findStudent(studentId);
      if (!s) return res.status(404).json({ message: "O'quvchi topilmadi" });
      targets = [s];
    } else {
      targets = await User.find({ role: 'student', group_name: groupName, status: P.NOT_PAUSED });
      if (!targets.length) return res.status(404).json({ message: `"${groupName}" guruhida o‘quvchi topilmadi` });
    }

    let updated = 0;
    for (const u of targets) {
      const nextBall = Math.max(0, (Number(u.ball) || 0) + delta);
      await User.updateOne({ _id: u._id }, { $set: { ball: nextBall } });
      updated++;
    }

    res.status(200).json({
      message: delta > 0
        ? `✅ ${updated} ta o‘quvchiga +${delta} bonus ball qo‘shildi`
        : `✅ ${updated} ta o‘quvchidan ${delta} ball olib tashlandi`,
      updated,
      delta,
    });
  } catch (error) {
    console.error('adjustBonusBall xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/**
 * POST /api/admin/students/:id/teacher-praise  { bonus?: 20 }
 * Ustoz 1-klik bilan o'quvchiga bonus ball beradi va ota-onasining Telegram botiga maqtov xabari yuboradi.
 */
const teacherPraiseStudent = async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student) return res.status(404).json({ message: "O'quvchi topilmadi" });
    const bonus = Math.max(5, Math.min(100, Math.round(Number(req.body?.bonus) || 20)));
    student.ball = (Number(student.ball) || 0) + bonus;
    await student.save();

    let notified = 0;
    if (process.env.TELEGRAM_BOT_TOKEN && Array.isArray(student.parent_chats) && student.parent_chats.length) {
      try {
        const tg = { sendMessage: (chat_id, text) => fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id, text, parse_mode: 'HTML' }) }).then((r) => { if (!r.ok) throw new Error('tg'); }) };
        const msg = `🌟 <b>Husanboy Ustozdan Maqtov!</b>\n\nAssalomu alaykum! Ustoz bugun farzandingiz <b>${student.full_name}</b> ning darsdagi faolligi va harakatidan juda mamnun!\n\n🎁 Qo‘shimcha <b>+${bonus} Bonus ball</b> taqdim etildi! 🏆`;
        for (const chatId of student.parent_chats) {
          if (await tg.sendMessage(chatId, msg).then(() => true, () => false)) notified++;
        }
      } catch (_) {}
    }

    res.status(200).json({
      message: notified > 0
        ? `🌟 +${bonus} Bonus ball berildi va ${notified} ta ota-onaga Telegram maqtov yuborildi!`
        : `🌟 +${bonus} Bonus ball berildi! (Ota-ona hali botga ulanmagan)`,
      bonus,
      notified,
      student: publicUser(student),
    });
  } catch (error) {
    console.error('teacherPraiseStudent xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

module.exports = { findStudent, applyCourseDay, teacherPraiseStudent, adjustBonusBall, placeStudent, setStudentDay, studentCard, listStudents, unblockStudent, getStudentDetails, deleteStudent };
