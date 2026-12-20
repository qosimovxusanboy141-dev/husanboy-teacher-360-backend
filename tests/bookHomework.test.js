const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, tch, par;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Vazifa Bir', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Vazifa Ustoz', password: 'pass12345', phone: '90 565 65 65', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '905656565', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 565 65 65', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });

test("kitob uy vazifasi: ustoz beradi, o'quvchi topshiradi, ota-onaga hisobot, ustoz kim bajarganini ko'radi", async () => {
  assert.equal((await t.call('POST', '/api/bookhw', { token: tch, body: { group: '2-guruh', level: 'A1', unit: 1, day: 2, ex_ids: ['g_form'] } })).status, 403);
  const c = await t.call('POST', '/api/bookhw', { token: tch, body: { group: '1-guruh', level: 'A1', unit: 1, day: 2, ex_ids: ['g_form', 'h1'], title: 'Ertagacha' } });
  assert.equal(c.status, 201); assert.equal(c.data.to, 1);
  const mine = (await t.call('GET', '/api/bookhw', { token: s1.token })).data.homework;
  assert.equal(mine.length, 1); assert.equal(mine[0].result, null); assert.deepEqual(mine[0].ex_ids, ['g_form', 'h1']);
  const sub = await t.call('POST', `/api/bookhw/${mine[0].id}/submit`, { token: s1.token, body: { items: [{ ex: 'g_form', title: 'am/are', total: 4, correct: 3 }, { ex: 'h1', title: 'Mashq 1', total: 6, correct: 2 }, { ex: 'zz', title: 'begona', total: 10, correct: 10 }] } });
  assert.equal(sub.data.pct, 50);
  // yomonroq qayta topshirish natijani tushirmaydi
  assert.equal((await t.call('POST', `/api/bookhw/${mine[0].id}/submit`, { token: s1.token, body: { items: [{ ex: 'h1', total: 6, correct: 1 }] } })).data.kept, true);
  const ev = (await t.call('GET', '/api/events', { token: par })).data.events.find((e) => e.type === 'book_score');
  assert.match(ev.title, /uy vazifasi — 5\/10 \(50%\)/); assert.match(ev.body, /Qiyinchilik: Mashq 1/);
  const st = (await t.call('GET', '/api/bookhw', { token: tch })).data.homework[0];
  assert.equal(st.done, 1); assert.equal(st.total, 1); assert.equal(st.avg, 50);
  // darsdagi baho va uydagi baho alohida saqlanadi
  await t.call('POST', '/api/journal/book', { token: tch, body: { group: '1-guruh', level: 'A1', unit: 1, day: 2, rows: [{ student_id: s1.user.id, items: [{ ex: 'g_form', title: 'x', total: 4, correct: 4 }] }] } });
  assert.equal(await require('../models/BookScore').countDocuments({ user: s1.user.id }), 2);
});
