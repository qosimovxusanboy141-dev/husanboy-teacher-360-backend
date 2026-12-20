const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t;
before(async () => { t = await H.setup(); });
after(async () => { await t.teardown(); });

test("birinchi sozlash: faqat SETUP_CODE bilan, bir marta; rahbar PIN siz hech narsaga kira olmaydi; PIN 5 xato — blok", async () => {
  assert.equal((await t.call('GET', '/api/auth/setup-status')).data.needed, true);
  assert.equal((await t.call('POST', '/api/auth/setup', { body: { code: 'xato-kod-0000', full_name: 'Bosh Rahbar', password: 'rahbar12345' } })).status, 403);
  const s = await t.call('POST', '/api/auth/setup', { body: { code: 'test-setup-code-777', full_name: 'Bosh Rahbar', password: 'rahbar12345' } });
  assert.equal(s.status, 201); assert.equal(s.data.pin_required, true);
  assert.equal((await t.call('POST', '/api/auth/setup', { body: { code: 'test-setup-code-777', full_name: 'Ikkinchi', password: 'rahbar12345' } })).status, 410);
  assert.equal((await t.call('GET', '/api/auth/setup-status')).data.needed, false);
  // PIN o'rnatilmagan: boshqa yo'llar yopiq
  assert.equal((await t.call('GET', '/api/billing/students', { token: s.data.token })).data.pin_required, true);
  const set = await t.call('POST', '/api/auth/pin/set', { token: s.data.token, body: { pin: '4321' } });
  assert.equal(set.status, 200);
  assert.equal((await t.call('GET', '/api/billing/students', { token: set.data.token })).status, 200);
  // qayta kirish: parol -> PIN
  const l = await t.call('POST', '/api/auth/login', { body: { full_name: 'Bosh Rahbar', password: 'rahbar12345' } });
  assert.equal(l.data.pin_required, true); assert.equal(l.data.pin_set, true);
  assert.equal((await t.call('GET', '/api/admin/students', { token: l.data.token })).status, 403);
  for (let i = 0; i < 4; i++) assert.equal((await t.call('POST', '/api/auth/pin/verify', { token: l.data.token, body: { pin: '0000' } })).status, 401);
  assert.equal((await t.call('POST', '/api/auth/pin/verify', { token: l.data.token, body: { pin: '0000' } })).status, 401);
  assert.equal((await t.call('POST', '/api/auth/pin/verify', { token: l.data.token, body: { pin: '4321' } })).status, 429);
  // PIN o'rnatishni boshqa rol qila olmaydi
  const st = await t.makeStudent('Pin Bola');
  assert.equal((await t.call('POST', '/api/auth/pin/set', { token: st.token, body: { pin: '1111' } })).status, 403);
});
