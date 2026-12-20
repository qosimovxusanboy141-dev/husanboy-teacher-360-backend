const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t;
before(async () => { t = await H.setup(); });
after(async () => { await t.teardown(); });

test('telefon bilan ro\'yxat va kirish; ism bilan kirish ham ishlaydi; telefon takrorlanmaydi', async () => {
  const r = await t.call('POST', '/api/auth/register', { body: { full_name: 'Aziz Karimov', password: 'pass1234', phone: '+998 90 123-45-67' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.phone, '998901234567');
  assert.equal((await t.call('POST', '/api/auth/login', { body: { phone: '90 123 45 67', password: 'pass1234' } })).status, 200);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { full_name: 'aziz karimov', password: 'pass1234' } })).status, 200);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { phone: '901234567', password: 'xato' } })).status, 401);
  // bir xil ismli ikkinchi o'quvchi telefon bilan ham ro'yxatdan o'ta olmaydi (ism unikal qoladi), lekin telefon takrorlansa 409
  assert.equal((await t.call('POST', '/api/auth/register', { body: { full_name: 'Boshqa Bola', password: 'pass1234', phone: '998901234567' } })).status, 409);
  assert.equal((await t.call('POST', '/api/auth/register', { body: { full_name: 'Uchinchi', password: 'pass1234', phone: '12345' } })).status, 400);
  // admin telefon biriktiradi
  const admin = await t.makeAdmin();
  const s = await t.call('POST', '/api/auth/register', { body: { full_name: 'Telefonsiz', password: 'pass1234' } });
  assert.equal((await t.call('POST', `/api/admin/students/${s.data.user.id}/placement`, { token: admin, body: { phone: '93 111 22 33' } })).status, 200);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { phone: '+998931112233', password: 'pass1234' } })).status, 200);
  assert.equal((await t.call('POST', `/api/admin/students/${s.data.user.id}/placement`, { token: admin, body: { phone: '90 123 45 67' } })).status, 409);
});
