const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const User = require('../models/User');
let t, admin, adm2;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  await t.call('POST', '/api/staff/administrators', { token: admin, body: { full_name: 'ID Opa', phone: '90 818 18 18', password: 'idopa123' } });
  adm2 = await t.withPin((await t.call('POST', '/api/auth/login', { body: { phone: '908181818', password: 'idopa123' } })).data.token, '5678');
});
after(async () => { process.env.ALLOW_SELF_REGISTER = '1'; await t.teardown(); });

test("ID raqam: bir xil ism ruxsat, ID bilan kirish, parol tiklash, o'z-o'zidan ro'yxat yopiq", async () => {
  const a = await t.call('POST', '/api/staff/students/new', { token: adm2, body: { full_name: 'Ali  Valiyev', group: '1-guruh' } });
  const b = await t.call('POST', '/api/staff/students/new', { token: admin, body: { full_name: 'Ali Valiyev', group: '2-guruh' } });
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(a.data.full_name, 'Ali Valiyev'); assert.equal(b.data.full_name, 'Ali Valiyev');
  assert.ok(a.data.uid >= 100001); assert.notEqual(a.data.uid, b.data.uid);
  assert.match(a.data.password, /^\d{6}$/); assert.match(a.data.parent_code, /^\d{6}$/);
  assert.equal((await t.call('POST', '/api/staff/students/new', { token: admin, body: { full_name: 'Ali', group: '1-guruh' } })).status, 400);

  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: 'Ali Valiyev', password: a.data.password } })).status, 409);
  const l1 = await t.call('POST', '/api/auth/login', { body: { login: String(a.data.uid), password: a.data.password } });
  assert.equal(l1.status, 200); assert.equal(l1.data.user.uid, a.data.uid); assert.equal(l1.data.user.group_name, '1-guruh');
  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: `#${b.data.uid}`, password: b.data.password } })).data.user.group_name, '2-guruh');
  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: String(b.data.uid), password: a.data.password } })).status, 401);

  const r = await t.call('POST', `/api/staff/students/${a.data.id}/reset-password`, { token: adm2 });
  assert.equal(r.status, 200);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: String(a.data.uid), password: a.data.password } })).status, r.data.password === a.data.password ? 200 : 401);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: String(a.data.uid), password: r.data.password } })).status, 200);
  const pc = await t.call('POST', `/api/staff/students/${a.data.id}/new-parent-code`, { token: adm2 });
  assert.equal(pc.status, 201);
  assert.equal((await t.call('POST', `/api/staff/students/${a.data.id}/reset-password`, { token: l1.data.token })).status, 403);

  const bl = (await t.call('GET', '/api/billing/students', { token: adm2 })).data.rows;
  assert.equal(bl.find((x) => x.id === a.data.id).uid, a.data.uid);

  delete process.env.ALLOW_SELF_REGISTER;
  assert.equal((await t.call('POST', '/api/auth/register', { body: { full_name: 'Ozi Yozildi', password: 'pass1234', group_name: '1-guruh' } })).status, 403);
  assert.equal((await t.call('GET', '/api/auth/setup-status')).data.allow_register, false);
  process.env.ALLOW_SELF_REGISTER = '1';

  // eski yozuv: ID'si yo'q — ishga tushganda beriladi
  await User.collection.insertOne({ full_name: 'Eski Odam', name_key: 'eski odam', role: 'student', password_hash: 'x' });
  const n = await require('../lib/uid').ensureUids();
  assert.ok(n >= 1);
  const e = await User.findOne({ name_key: 'eski odam' }).lean();
  assert.ok(e.uid > b.data.uid);
});
