/**
 * O'quvchilarni 450 kunlik kursdan 360 kunlik kursga ko'chirish.
 *   node scripts/migrate360.js            -> faqat ko'rsatadi (hech narsa yozmaydi)
 *   node scripts/migrate360.js --apply    -> zaxira oladi va ko'chiradi
 * Xavfsiz: qayta ishga tushirilsa, ko'chirilganlarga tegmaydi (state.cv === 360).
 * Zaxira: `backup_migrate360` kolleksiyasiga har o'quvchining eski holati va maydonlari yoziladi.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const CourseState = require('../models/CourseState');
const { levelForCourseDay } = require('../lib/courseMerge');
const { CV, mapOldDay, convertState, LEVEL_START } = require('../lib/migrate360');

(async () => {
  const apply = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGO_URI);
  const backup = mongoose.connection.collection('backup_migrate360');
  const students = await User.find({ role: 'student' }).select('full_name level current_day course_day course_days_done').lean();
  let moved = 0, skipped = 0;
  for (const u of students) {
    const cs = await CourseState.findOne({ user: u._id }).lean();
    if (cs && cs.state && cs.state.cv === CV) { skipped++; continue; }
    const oldDay = cs ? (Number(cs.state && cs.state.u) || 0) + 1 : (u.course_day || 0);
    const newDay = oldDay > 0 && cs ? mapOldDay(oldDay) : (LEVEL_START[u.level] || 1);
    console.log(`${u.full_name}: eski ${oldDay || '-'} (${u.level}) -> yangi ${newDay}`);
    if (!apply) continue;
    await backup.insertOne({ user: u._id, at: new Date(), user_fields: u, course_state: cs || null });
    const state = convertState(cs ? cs.state : {}, newDay);
    await CourseState.updateOne({ user: u._id }, { $set: { state, course_day: newDay, days_done: newDay - 1, override: null } }, { upsert: true });
    await User.updateOne({ _id: u._id }, { $set: { course_day: newDay, current_day: newDay, course_days_done: newDay - 1, level: levelForCourseDay(newDay) } });
    moved++;
  }
  console.log(apply ? `Ko'chirildi: ${moved}, oldin ko'chirilgan: ${skipped}` : `Ko'rsatildi (yozilmadi). Ko'chirish uchun: --apply. Oldin ko'chirilgan: ${skipped}`);
  await mongoose.disconnect();
})().catch((e) => { console.error('Xato:', e.message); process.exit(1); });
