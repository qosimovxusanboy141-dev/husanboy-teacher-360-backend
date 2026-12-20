const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const D = require('../lib/dayStatus');
let t, admin, t1, t2, par, s1, t2id;
const today = D.tashkentNow().date;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Orin Bola', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Asosiy Ustoz', password: 'pass12345', phone: '90 616 16 16', groups: ['1-guruh'] } });
  t2id = (await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Orinbosar Ustoz', password: 'pass12345', phone: '90 626 26 26', groups: ['2-guruh'] } })).data.teacher.id;
  t1 = (await t.call('POST', '/api/auth/login', { body: { phone: '906161616', password: 'pass12345' } })).data.token;
  t2 = (await t.call('POST', '/api/auth/login', { body: { phone: '906262626', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 616 16 16', code, password: 'ota123456' } })).data.token;
  await t.call('PATCH', '/api/schedule/week', { token: admin, body: { group: '1-guruh', lesson_days: [1, 2, 3, 4, 5, 6, 7], lesson_time: '23:50' } });
});
after(async () => { await t.teardown(); });

test("o'rinbosar: shu kunlari jurnal va davomat ochiladi, ota-onaga xabar, asosiy ustozda «o'rinbosar o'tadi», bekor qilinadi", async () => {
  assert.equal((await t.call('PUT', '/api/journal/mark', { token: t2, body: { student_id: s1.user.id, date: today, status: 'present' } })).status, 403);
  assert.equal((await t.call('POST', '/api/subs', { token: t1, body: { group: '1-guruh', from: today, to: today, teacher_id: t2id } })).status, 403);
  const c = await t.call('POST', '/api/subs', { token: admin, body: { group: '1-guruh', from: today, to: D.addDays(today, 1), teacher_id: t2id, reason: 'Ustoz kasal' } });
  assert.equal(c.status, 201);
  assert.equal((await t.call('POST', '/api/subs', { token: admin, body: { group: '1-guruh', from: D.addDays(today, 1), to: D.addDays(today, 2), teacher_id: t2id } })).status, 409);
  assert.equal((await t.call('PUT', '/api/journal/mark', { token: t2, body: { student_id: s1.user.id, date: today, status: 'present' } })).status, 200);
  const l2 = (await t.call('GET', '/api/shifts/today', { token: t2 })).data.lessons.find((x) => x.group === '1-guruh');
  assert.equal(l2.substitute, true);
  const l1 = (await t.call('GET', '/api/shifts/today', { token: t1 })).data.lessons.find((x) => x.group === '1-guruh');
  assert.equal(l1.handed_to, 'Orinbosar Ustoz');
  assert.equal((await t.call('POST', '/api/shifts/1-guruh/arrive', { token: t1 })).status, 403);
  assert.equal((await t.call('POST', '/api/shifts/1-guruh/arrive', { token: t2 })).status, 200);
  assert.ok((await t.call('GET', '/api/events', { token: par })).data.events.some((e) => e.type === 'substitute' && /Orinbosar Ustoz/.test(e.title)));
  const rows = (await t.call('GET', '/api/shifts', { token: admin })).data.rows; assert.equal(rows.find((r) => r.group === '1-guruh').substitute, true);
  assert.equal((await t.call('DELETE', `/api/subs/${c.data.id}`, { token: admin })).status, 200);
  assert.equal((await t.call('PUT', '/api/journal/mark', { token: t2, body: { student_id: s1.user.id, date: today, status: 'late', late_min: 5 } })).status, 403);
});
