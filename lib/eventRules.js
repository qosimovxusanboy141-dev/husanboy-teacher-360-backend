/**
 * Avtomatik ogohlantirish qoidalari (kuniga bir necha marta ishlaydi, kalitlar takrorlanishdan saqlaydi):
 *  1) Ketma-ket 2+ dars kuni kunlik dars qilinmagan  -> o'quvchi, ota-ona, ustoz (3+ bo'lsa "jiddiy")
 *  2) Ketma-ket 3 marta darsga kelmagan (davomat)   -> ota-ona, ustoz (jiddiy)
 *  3) To'lov muddati 3 kun ichida tugaydi / o'tgan  -> ota-ona
 *  4) Soat 21:00 dan keyin: bugun darsi bo'lgan guruh jurnali bo'sh -> ustoz (rahbar hammasini ko'radi)
 *  Muzlatilgan va arxivdagi o'quvchilar bo'yicha hech narsa yuborilmaydi (lib/pause.js).
 *  5) Saqlangan, lekin ota-onaga yuborilmagan kitob ballari -> 1 soatdan keyin o'zi ketadi
 */
const User = require('../models/User');
const CourseState = require('../models/CourseState');
const KidsState = require('../models/KidsState');
const Attendance = require('../models/Attendance');
const D = require('./dayStatus');
const G = require('./groups');
const { emit } = require('./events');
const P = require('./pause');
const O = require('./org');

const lastRun = new Map(); // markaz -> oxirgi marta
async function runRules({ force = false } = {}) {
  if (require('mongoose').connection.readyState !== 1) return { skipped: 'db' };
  if (!force && Date.now() - (lastRun.get(O.one()) || 0) < 10 * 60 * 1000) return { skipped: true };
  lastRun.set(O.one(), Date.now());
  const out = { risk: 0, absent: 0, pay: 0, journal: 0 };
  const now = D.tashkentNow();
  await P.sync({ force }); // sanasi kelgan muzlatishlar, "ertaga qaytadi" va "Qaytdimi?" xabarlari
  // Ustoz yuborishni unutgan kitob ballari (1 soatdan keyin; tunda emas)
  if (now.hour >= 8 && now.hour < 22) out.book = await require('../controllers/bookGradeController').sendStale().catch((e) => { console.error('kitob hisoboti:', e.message); return 0; });
  const groups = await G.listGroups();
  const gBy = new Map(groups.map((g) => [g.name, g]));
  const students = await User.find({ role: 'student', status: P.ACTIVE }).select('full_name group_name excused_dates createdAt program subscription_end_date extension_until on_trial status pause freezes').lean();
  if (!students.length) return out;
  const ids = students.map((s) => s._id);
  const states = new Map((await CourseState.find({ user: { $in: ids } }).select('user state.pts state.d').lean()).map((c) => [String(c.user), c.state]));
  for (const k of await KidsState.find({ user: { $in: ids } }).select('user data').lean()) {
    let log = {}; try { log = JSON.parse(k.data || '{}').log || {}; } catch (e) { log = {}; }
    const pts = {}; for (const [d, n] of Object.entries(log)) if (Number(n) > 0 && Number.isInteger(Number(d))) pts[d] = { date: new Date(Number(d) * 864e5).toISOString().slice(0, 10) };
    states.set(String(k.user), { pts, d: {} });
  }
  // 1) kunlik dars
  for (const s of students) {
    const joined = s.createdAt ? D.tashkentNow(new Date(s.createdAt)).date : null;
    const st = D.studentStatus({ group: gBy.get(s.group_name) || null, state: states.get(String(s._id)) || { pts: {}, d: {} }, excused_dates: P.excusedDates(s), today: now.date, hour: now.hour, joined });
    if (st.missed_in_row >= 2) {
      out.risk++;
      await emit({ type: 'risk_lesson', key: `risk:lesson:${s._id}:${now.date}`, severity: st.missed_in_row >= 3 ? 'critical' : 'warn', student: s, notify: ['student', 'parents', 'teachers'],
        title: `${s.full_name}: ${st.missed_in_row} dars kuni ketma-ket kunlik dars qilinmadi`, body: "Iltimos, farzandingiz bilan gaplashing. Ustoz xabardor.", data: { missed_in_row: st.missed_in_row } });
    }
  }
  // 2) ketma-ket 3 marta kelmagan
  const since = D.addDays(now.date, -30);
  const att = await Attendance.find({ user: { $in: ids }, date: { $gte: since } }).select('user date status').sort({ date: -1 }).lean();
  const byU = new Map(); for (const a of att) { const k = String(a.user); if (!byU.has(k)) byU.set(k, []); byU.get(k).push(a); }
  for (const s of students) {
    const L = (byU.get(String(s._id)) || []).slice(0, 3);
    if (L.length === 3 && L.every((a) => a.status === 'absent')) {
      out.absent++;
      await emit({ type: 'risk_absent', key: `risk:absent:${s._id}:${L[0].date}`, severity: 'critical', student: s, notify: ['parents', 'teachers'],
        title: `${s.full_name}: ketma-ket 3 marta darsga kelmadi`, body: `Oxirgi darslar: ${L.map((a) => a.date).reverse().join(', ')}`, data: { dates: L.map((a) => a.date) } });
    }
  }
  // 3) to'lov eslatmalari (ota-ona va o'quvchiga): muddatga N kun qolganda, to'lov kuni, muhlat tugashidan va yopilishdan 1 kun oldin
  const S = require('./subscription'), Bl = require('./billing').billing();
  const fmt = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
  for (const s of students) {
    const end = S.accessEnd(s); if (!end) continue;
    const endStr = D.tashkentNow(end).date, today = now.date;
    const gEnd = S.graceEnd(end, s), gStr = D.tashkentNow(new Date(gEnd.getTime() - 1)).date;
    const ext = s.extension_until && new Date(s.extension_until) >= end - 1000 && s.extension_until > s.subscription_end_date;
    const left = Math.round((Date.parse(endStr) - Date.parse(today)) / 864e5);
    const n = ['parents', 'student'];
    if (left >= 1 && left <= Bl.remind_days) {
      out.pay++; await emit({ type: 'payment_soon', key: `pay:soon:${s._id}:${endStr}`, severity: 'warn', student: s, notify: n, title: ext ? `${s.full_name}: muhlat ${fmt(endStr)} da tugaydi` : `${s.full_name}: to'lovga ${left} kun qoldi`, body: `Darslar ${fmt(endStr)} gacha ochiq.`, data: { end: endStr } });
    } else if (left === 0) {
      out.pay++; await emit({ type: 'payment_soon', key: `pay:due:${s._id}:${endStr}`, severity: 'warn', student: s, notify: n, title: ext ? `${s.full_name}: muhlat bugun tugaydi` : `${s.full_name}: bugun to'lov kuni`, body: `Darslar bugun (${fmt(endStr)}) gacha ochiq.`, data: { end: endStr } });
    } else if (left < 0) {
      const toBlock = Math.round((Date.parse(gStr) - Date.parse(today)) / 864e5);
      out.pay++;
      await emit({ type: 'payment_overdue', key: `pay:over:${s._id}:${endStr}`, severity: 'critical', student: s, notify: n, title: `${s.full_name}: to'lov muddati o'tdi`, body: s.on_trial ? 'Sinov muddati tugadi. Darslarni davom ettirish uchun to\'lov kerak.' : `Muddat: ${fmt(endStr)}. To'lanmasa, darslar ${fmt(gStr)} dan keyin yopiladi.`, data: { end: endStr } });
      if (toBlock === 1) await emit({ type: 'payment_overdue', key: `pay:block:${s._id}:${endStr}`, severity: 'critical', student: s, notify: n, title: `${s.full_name}: darslar ertaga yopiladi`, body: `To'lov qilinmasa, ${fmt(gStr)} kuni oxirida ilova yopiladi.`, data: { end: endStr } });
    }
  }
  // 4) jurnal to'ldirilmagan (21:00 dan keyin)
  if (now.hour >= 21) {
    const todayAtt = new Set(att.filter((a) => a.date === now.date).map((a) => String(a.user)));
    const byG = new Map(); for (const s of students) if (s.group_name) { if (!byG.has(s.group_name)) byG.set(s.group_name, []); byG.get(s.group_name).push(s); }
    for (const [name, list] of byG) {
      if (!D.isLessonDay(gBy.get(name) || null, now.date)) continue;
      if (list.some((s) => todayAtt.has(String(s._id)))) continue;
      const teachers = (await User.find({ role: 'teacher', teacher_groups: name }).select('_id').lean()).map((t) => t._id);
      out.journal++;
      await emit({ type: 'journal_missing', key: `journal:${name}:${now.date}`, severity: 'warn', group: name, to: teachers, title: `${name}: bugungi dars jurnali to'ldirilmadi`, body: `${now.date} — davomat belgilanmagan` });
    }
  }
  return out;
}

module.exports = { runRules };
