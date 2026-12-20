const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, tch, s1, s2, par;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/staff/students/new', { token: admin, body: { full_name: 'Kichik Ali', group: '2-guruh' } })).data;
  s2 = (await t.call('POST', '/api/staff/students/new', { token: admin, body: { full_name: 'Kichik Vali', group: '2-guruh' } })).data;
  for (const s of [s1, s2]) assert.equal((await t.call('POST', `/api/admin/students/${s.id}/placement`, { token: admin, body: { program: 'kids', kids_day: 23 } })).status, 200);
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Kids Ustoz', password: 'pass12345', phone: '90 737 37 37', groups: ['2-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '907373737', password: 'pass12345' } })).data.token;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 737 37 37', code: s1.parent_code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });

test("kids guruhi: jurnal kids kitobini ko'rsatadi, K1 natijasi saqlanadi va ota-onaga «1-kitob · 23-kun» bo'lib boradi", async () => {
  const v = (await t.call('GET', '/api/journal?group=2-guruh', { token: tch })).data;
  assert.equal(v.program, 'kids');
  assert.equal(v.kids_day, 23);
  const r = await t.call('POST', '/api/journal/book', { token: tch, body: { group: '2-guruh', level: 'K1', unit: 3, day: 3, rows: [{ student_id: s1.id, items: [{ ex: 'pic', title: 'Rasm tagiga yozing', total: 6, correct: 5 }, { ex: 'test', title: 'Mini-test', total: 5, correct: 2 }] }] } });
  assert.equal(r.status, 200); assert.equal(r.data.saved, 1);
  const ev = (await t.call('GET', '/api/events', { token: par })).data.events.find((e) => e.type === 'book_score');
  assert.ok(ev, 'ota-onaga xabar');
  assert.match(ev.title, /7\/11/);
  assert.match(ev.body, /1-kitob · 23-kun/);
  assert.match(ev.body, /Qiyinchilik: Mini-test/);
  assert.equal((await t.call('POST', '/api/journal/book', { token: tch, body: { group: '2-guruh', level: 'K3', unit: 1, day: 1, rows: [] } })).status, 400);
  // asosiy guruh o'zgarmagan
  assert.equal((await t.call('GET', '/api/journal?group=1-guruh', { token: admin })).data.program, 'main');
});
