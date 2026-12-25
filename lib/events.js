/**
 * Voqealar markazi: emit() — voqeani yozadi va kerakli odamlarga ko'rinadigan qiladi.
 * Hech qachon asosiy amalni buzmaydi: xato bo'lsa faqat logga yoziladi.
 *
 *   emit({ type, title, body, severity, actor, student, notify:['student','parents','teachers'], to:[ids], key, data, twin })
 */
const Event = require('../models/Event');
const User = require('../models/User');

async function recipients(student, notify, extra) {
  const ids = new Set((extra || []).map(String));
  if (student && notify && notify.length) {
    if (notify.includes('student')) ids.add(String(student._id));
    if (notify.includes('parents')) (await User.find({ role: 'parent', children: student._id }).select('_id').lean()).forEach((u) => ids.add(String(u._id)));
    if (notify.includes('teachers') && student.group_name) (await User.find({ role: 'teacher', teacher_groups: student.group_name }).select('_id').lean()).forEach((u) => ids.add(String(u._id)));
  }
  return [...ids];
}

async function emit(ev) {
  try {
    let student = ev.student || null;
    if (student && !student.full_name) student = await User.findById(student).select('_id full_name group_name').lean();
    const to = await recipients(student, ev.notify, ev.to);
    const doc = {
      type: ev.type, severity: ev.severity || 'info',
      actor: ev.actor ? ev.actor._id || ev.actor : null, actor_name: (ev.actor && ev.actor.full_name) || ev.actor_name || '',
      student: student ? student._id : null, student_name: student ? student.full_name : '', group: student ? student.group_name || null : ev.group || null,
      title: String(ev.title).slice(0, 140), body: String(ev.body || '').slice(0, 600), data: ev.data || null, to, ...(ev.twin ? { twin: true } : {}),
    };
    if (ev.key) {
      // bir xil kalit: yangilanadi va qaytadan "o'qilmagan" bo'ladi
      await Event.updateOne({ key: ev.key }, { $set: { ...doc, read_by: [] } }, { upsert: true });
    } else await Event.create(doc);
    if (to.length && ev.push !== false) require('./push').pushTo(to.filter((id) => !ev.actor || String(ev.actor._id || ev.actor) !== id), { title: doc.title, body: doc.body, data: { type: doc.type } });
  } catch (e) { console.error('event xatosi:', ev && ev.type, e.message); }
}

const ATT = { present: ['Darsga keldi', 'info'], late: ['Darsga kechikib keldi', 'info'], absent: ['Darsga kelmadi', 'warn'], excused: ['Sababli qoldirdi', 'info'] };
function attendanceEvent(student, date, status, actor, extra) {
  if (status === 'clear') return Event.deleteOne({ key: `att:${student._id}:${date}` }).catch(() => {});
  const [t, sev] = ATT[status] || ['Davomat', 'info'];
  const mins = extra && extra.late_min ? ` (${extra.late_min} daqiqa)` : '';
  return emit({ type: 'attendance', key: `att:${student._id}:${date}`, severity: sev, actor, student, notify: ['student', 'parents'], title: `${student.full_name}: ${t}${mins}`, body: `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)} kungi dars`, data: { date, status, ...(extra || {}) } });
}

module.exports = { emit, attendanceEvent, recipients };
