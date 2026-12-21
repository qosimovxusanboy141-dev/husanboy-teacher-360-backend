const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin;
before(async () => { t = await H.setup(); admin = await t.makeAdmin(); });
after(async () => { await t.teardown(); });
test("xodim o'z ismini o'zgartiradi; o'quvchi o'zgartira olmaydi", async () => {
  const r = await t.call('POST', '/api/auth/profile', { token: admin, body: { full_name: '  Qosimov   Husanboy ' } });
  assert.equal(r.status, 200); assert.equal(r.data.full_name, 'Qosimov Husanboy');
  assert.equal((await t.call('GET', '/api/auth/me', { token: admin })).data.user.full_name, 'Qosimov Husanboy');
  assert.equal((await t.call('POST', '/api/auth/profile', { token: admin, body: { full_name: 'Q' } })).status, 400);
  const s = (await t.call('POST', '/api/staff/students/new', { token: admin, body: { full_name: 'Oddiy Bola', group: '1-guruh' } })).data;
  const st = (await t.call('POST', '/api/auth/login', { body: { login: String(s.uid), password: s.password } })).data.token;
  assert.equal((await t.call('POST', '/api/auth/profile', { token: st, body: { full_name: 'Boshqa Ism' } })).status, 403);
});
