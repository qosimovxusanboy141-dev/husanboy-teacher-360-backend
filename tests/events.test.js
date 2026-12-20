const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const User = require('../models/User');
const { runRules } = require('../lib/eventRules');
let t, admin, s1, s2, tch, par;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Voqea Bir', '1-guruh'); s2 = await reg('Voqea Ikki', '2-guruh');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Voqea Ustoz', password: 'pass12345', phone: '90 333 44 55', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '903334455', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 666 77 88', code, password: 'ota123456', full_name: 'Voqea Ota' } })).data.token;
});
after(async () => { await t.teardown(); });
const Y = new Date(Date.now() + 5 * 3600e3 - 864e5).toISOString().slice(0, 10);
const ev = async (tok, q = '') => (await t.call('GET', '/api/events' + q, { token: tok })).data;

test("davomat va dars: ota-ona, o'quvchi, ustoz va rahbar kerakli voqeani ko'radi", async () => {
  assert.equal((await t.call('PUT', '/api/class/attendance', { token: tch, body: { student_id: s1.user.id, date: Y, status: 'absent' } })).status, 200);
  let p = await ev(par);
  assert.equal(p.events.length, 1);
  assert.match(p.events[0].title, /Darsga kelmadi/);
  assert.equal(p.events[0].severity, 'warn');
  assert.equal(p.unread, 1);
  // holat o'zgarsa bitta voqea yangilanadi (takrorlanmaydi)
  await t.call('PUT', '/api/class/attendance', { token: tch, body: { student_id: s1.user.id, date: Y, status: 'present' } });
  p = await ev(par);
  assert.equal(p.events.length, 1); assert.match(p.events[0].title, /Darsga keldi/);
  assert.equal((await ev(s1.token)).events.length, 1);
  assert.equal((await ev(s2.token)).events.length, 0);
  // kunlik dars -> ota-ona va ustoz
  await t.call('POST', '/api/student/day-score', { token: s1.token, body: { day: 3, score: 88 } });
  assert.ok((await ev(par)).events.some((e) => e.type === 'lesson_done' && /88 ball/.test(e.title)));
  assert.ok((await ev(tch)).events.some((e) => e.type === 'lesson_done'));
  // rahbar hammasini ko'radi
  const a = await ev(admin);
  assert.ok(a.events.length >= 2);
  // o'qildi
  const ids = (await ev(par)).events.map((e) => e.id);
  assert.equal((await t.call('POST', '/api/events/read', { token: par, body: { ids } })).status, 200);
  assert.equal((await t.call('GET', '/api/events/count', { token: par })).data.unread, 0);
  // boshqa birovning voqeasini o'qilgan qila olmaydi
  const sid = (await ev(admin)).events[0].id;
  assert.equal((await t.call('POST', '/api/events/read', { token: s2.token, body: { ids: [sid] } })).data.updated, 0);
});

test("ota-ona savoli ustozga voqea bo'lib boradi; to'lov muddati o'tsa ota-onaga ogohlantirish", async () => {
  await t.call('POST', '/api/parent/ask-teacher', { token: par, body: { child_id: s1.user.id, body: 'Savol bor' } });
  assert.ok((await ev(tch)).events.some((e) => e.type === 'parent_question'));
  await User.updateOne({ _id: s1.user.id }, { subscription_end_date: new Date(Date.now() - 864e5) });
  const r = await runRules({ force: true });
  assert.ok(r.pay >= 1);
  const p = await ev(par, '?severity=critical');
  assert.ok(p.events.some((e) => e.type === 'payment_overdue'));
  // ikkinchi marta ishlasa takrorlanmaydi
  await runRules({ force: true });
  assert.equal((await ev(par)).events.filter((e) => e.type === 'payment_overdue').length, 1);
});
