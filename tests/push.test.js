const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const H = require('./helpers');
const User = require('../models/User');
let t, admin, s1, stok;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Push Bola', password: 'pass1234', group_name: '1-guruh' } })).data;
  stok = s1.token;
});
after(async () => { delete process.env.FIREBASE_SERVICE_ACCOUNT; require('../lib/push')._reset(); await t.teardown(); });

test("push: token saqlanadi (5 tagacha, boshqa hisobdan ko'chadi), kalitsiz o'chiq, kalit bilan FCM ga yuboradi va o'lik tokenni o'chiradi", async () => {
  assert.equal((await t.call('POST', '/api/push/token', { token: stok, body: { token: 'bad token!' } })).status, 400);
  const r = await t.call('POST', '/api/push/token', { token: stok, body: { token: 'tok_aaaaaaaaaaaaaaaaaaaaaaa1' } });
  assert.equal(r.status, 200); assert.equal(r.data.enabled, false);
  for (let i = 2; i <= 7; i++) await t.call('POST', '/api/push/token', { token: stok, body: { token: `tok_aaaaaaaaaaaaaaaaaaaaaaa${i}` } });
  let u = await User.findById(s1.user.id).select('+push_tokens').lean();
  assert.equal(u.push_tokens.length, 5); assert.equal(u.push_tokens[4], 'tok_aaaaaaaaaaaaaaaaaaaaaaa7');
  assert.equal((await User.findById(s1.user.id).lean()).push_tokens, undefined);

  const push = require('../lib/push');
  assert.deepEqual(await push.pushTo([s1.user.id], { title: 'x' }), { sent: 0 });
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo-proj', client_email: 'sa@demo.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  push._reset();
  const calls = []; const orig = global.fetch;
  global.fetch = async (url, opt) => {
    calls.push(String(url));
    if (String(url).includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'AT', expires_in: 3600 }) };
    const tk = JSON.parse(opt.body).message.token;
    return { ok: !tk.endsWith('3'), status: tk.endsWith('3') ? 404 : 200 };
  };
  try {
    const res = await push.pushTo([s1.user.id], { title: 'Salom', body: 'Test', data: { type: 'x' } });
    assert.equal(res.sent, 4);
    assert.ok(calls[0].includes('oauth2'));
    assert.ok(calls.some((c) => c.includes('/projects/demo-proj/messages:send')));
  } finally { global.fetch = orig; }
  u = await User.findById(s1.user.id).select('+push_tokens').lean();
  assert.equal(u.push_tokens.length, 4);
  assert.ok(!u.push_tokens.includes('tok_aaaaaaaaaaaaaaaaaaaaaaa3'));
});
