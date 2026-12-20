const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const D = require('../lib/dayStatus');
let t, admin, tch, par, s1;
const today = D.tashkentNow().date;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Smena Bola', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Smena Ustoz', password: 'pass12345', phone: '90 717 17 17', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '907171717', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 717 17 17', code, password: 'ota123456' } })).data.token;
  // bugun dars kuni, soat 00:05 (kechikish aniq bo'lishi uchun)
  await t.call('PATCH', '/api/schedule/week', { token: admin, body: { group: '1-guruh', lesson_days: [1, 2, 3, 4, 5, 6, 7], lesson_time: '00:05' } });
});
after(async () => { await t.teardown(); });

test("ustoz davomati: tartib, server vaqti, ota-onaga boshlandi/tugadi, vaqtlar faqat rahbar va administratorda", async () => {
  const td = (await t.call('GET', '/api/shifts/today', { token: tch })).data;
  assert.equal(td.lessons.length, 1); assert.equal(td.lessons[0].group, '1-guruh'); assert.equal(td.lessons[0].shift, null);
  assert.equal((await t.call('POST', '/api/shifts/1-guruh/start', { token: tch })).status, 400);
  assert.equal((await t.call('POST', '/api/shifts/2-guruh/arrive', { token: tch })).status, 403);
  assert.equal((await t.call('POST', '/api/shifts/1-guruh/arrive', { token: tch })).status, 200);
  assert.equal((await t.call('POST', '/api/shifts/1-guruh/arrive', { token: tch })).status, 409);
  assert.equal((await t.call('POST', '/api/shifts/1-guruh/start', { token: tch })).status, 200);
  const e1 = await t.call('POST', '/api/shifts/1-guruh/end', { token: tch });
  assert.equal(e1.status, 409); assert.equal(e1.data.journal_missing, true);
  await t.call('PUT', '/api/journal/mark', { token: tch, body: { student_id: s1.user.id, date: today, status: 'late', late_min: 10 } });
  assert.equal((await t.call('POST', '/api/shifts/1-guruh/end', { token: tch })).status, 200);
  const ev = (await t.call('GET', '/api/events', { token: par })).data.events;
  const st = ev.find((e) => e.type === 'lesson_start'), en = ev.find((e) => e.type === 'lesson_end');
  assert.ok(st && en); assert.match(en.body, /kechikib keldi \(10 daqiqa\)/);
  assert.doesNotMatch(st.title + st.body, /\d{2}:\d{2}/); // ota-onaga aniq vaqt yozilmaydi
  // aniq vaqtlar
  assert.equal((await t.call('GET', '/api/shifts', { token: tch })).status, 403);
  assert.equal((await t.call('GET', '/api/shifts', { token: par })).status, 403);
  const rows = (await t.call('GET', '/api/shifts', { token: admin })).data.rows;
  assert.equal(rows[0].state, 'done'); assert.match(rows[0].arrived, /^\d{2}:\d{2}$/);
  const m = (await t.call('GET', '/api/shifts/month', { token: admin })).data.teachers[0];
  assert.equal(m.lessons, 1);
  const k = (await t.call('GET', '/api/analytics/kpi', { token: admin })).data.teachers.find((x) => x.full_name === 'Smena Ustoz');
  assert.ok('punctual' in k);
});

test("avtomatik yopish va kelmagan ustoz ogohlantirishi", async () => {
  const C = require('../controllers/shiftController');
  const TS = require('../models/TeacherShift');
  await TS.create({ teacher: (await require('../models/User').findOne({ role: 'teacher' }))._id, teacher_name: 'Smena Ustoz', group: '2-guruh', date: D.addDays(today, -1), planned: '10:00', planned_minutes: 90, arrived_at: new Date(Date.now() - 86400000), started_at: new Date(Date.now() - 86400000) });
  const r = await C.shiftTick();
  assert.ok(r.closed >= 1);
  const s = await TS.findOne({ group: '2-guruh' }); assert.equal(s.auto_closed, true);
});
