// Yangi serverga ko'chish: eski server so'rovlarni yangisiga o'tkazib turadi (telefondagi 1-versiya ishlayveradi)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { setup } = require('./helpers');
const { forward } = require('../lib/forward');

let t, eski, url;
const ask = (path, { method = 'GET', body, token, ip, headers = {} } = {}) => fetch(url + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}), ...headers }, body: body && JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, h: r.headers, data: await r.json().catch(() => null) }));

before(async () => {
  t = await setup();
  eski = forward(t.base, 0, '127.0.0.1'); await new Promise((ok) => eski.once('listening', ok));
  url = `http://127.0.0.1:${eski.address().port}`;
});
after(async () => { eski.closeAllConnections(); await new Promise((ok) => eski.close(ok)); await t.teardown(); });

test("eski manzilga kelgan so'rov yangi serverda bajariladi: kirish, natija, rasm yuklash", async () => {
  const s = await t.makeStudent("Ko'chgan Bola");
  const r = await ask('/api/auth/login', { method: 'POST', body: { full_name: "Ko'chgan Bola", password: 'pass1234' } });
  assert.equal(r.status, 200);
  const me = await ask('/api/auth/me', { token: r.data.token });
  assert.equal(me.data.user.full_name, "Ko'chgan Bola");
  assert.equal((await ask('/api/auth/me')).status, 401); // xato kodi ham o'zgarmay qaytadi
  const katta = await ask('/api/student/pronunciation', { method: 'POST', token: s.token, body: { word: 'apple', audio_base64: 'A'.repeat(1_000_000), mime_type: 'x' } });
  assert.equal(katta.status, 400); // 1 MB tana to'liq yetib boradi, tekshiruv yangi serverda
});

test("parol tanlashdan himoya har kimni o'z IP si bilan sanaydi; imzosiz IP qabul qilinmaydi", async () => {
  const xato = (ip, headers) => ask('/api/auth/login', { method: 'POST', ip, headers, body: { full_name: 'Yoq Odam', password: 'xato' } });
  let st = 0; for (let i = 0; i < 31; i++) st = (await xato('10.1.1.1')).status;
  assert.equal(st, 429);
  assert.equal((await xato('10.1.1.2')).status, 401); // boshqa odam to'silmaydi
  assert.equal((await xato('10.1.1.1', { 'x-ht-ip': '10.9.9.9', 'x-ht-imzo': 'x' })).status, 429); // o'ylab topilgan IP bilan aylanib o'tib bo'lmaydi
  const togri = await fetch(`${t.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.1.1', 'x-ht-ip': '10.9.9.9', 'x-ht-imzo': 'a'.repeat(64) }, body: JSON.stringify({ full_name: 'Yoq Odam', password: 'xato' }) });
  assert.equal(togri.status, 429);
});

test("yangi server javob bermasa, tushunarli xabar chiqadi", async () => {
  const bosh = http.createServer().listen(0, '127.0.0.1'); await new Promise((ok) => bosh.once('listening', ok)); const p = bosh.address().port; await new Promise((ok) => bosh.close(ok));
  const f = forward(`http://127.0.0.1:${p}`, 0, '127.0.0.1'); await new Promise((ok) => f.once('listening', ok));
  const r = await fetch(`http://127.0.0.1:${f.address().port}/api/auth/me`); f.closeAllConnections(); f.close();
  assert.equal(r.status, 502); assert.match((await r.json()).message, /yangilanmoqda/);
});
