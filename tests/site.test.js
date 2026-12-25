/** Sayt: ochiq sahifa va ma'lumot, narx faqat egasi yoqsa, kitob buyurtmasi, profildagi skaner uchun sayt manzili, mustaqil o'quvchi belgisi */
process.env.PUBLIC_URL = 'https://namuna.uz/';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const P = require('../lib/platform');
let t, own;
before(async () => { t = await H.setup(); own = await t.makeAdmin('Bosh Egasi'); await P.boot(); });
after(async () => { await t.teardown(); });
const order = (x) => t.call('POST', '/api/public/request', { body: { kind: 'book', person: 'Aziza Olimova', phone: '901112233', city: 'Toshkent', books: ['A1, 1-qism', 'A1, 2-qism'], ...x } });

test('sayt hisobsiz ochiladi, faqat ruxsat berilgan matn turlari beriladi', async () => {
  const r = await fetch(`${t.base}/`), h = await r.text(); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/); assert.match(h, /Husanboy Teacher/); assert.match(h, /name="color-scheme"/);
  for (const p of ['/site.css', '/site.js', '/config.js', '/robots.txt']) assert.equal((await fetch(t.base + p)).status, 200, p);
  for (const p of ['/.env', '/server.js', '/package.json', '/..%2f..%2fserver.js', '/%2e%2e/%2e%2e/package.json']) assert.equal((await fetch(t.base + p)).status, 404, p);
});

test("ochiq ma'lumot: narxlar egasi yoqmaguncha chiqmaydi", async () => {
  const a = (await t.call('GET', '/api/public/info')).data; assert.equal(a.book_price, 150000); assert.equal(a.prices, undefined); assert.ok(a.trial_days > 0 && a.solo_trial_days > 0);
  assert.equal((await t.call('PUT', '/api/owner/settings', { token: own, body: { settings: { show_prices: true, book_price: 170000 } } })).status, 200);
  const b = (await t.call('GET', '/api/public/info')).data; assert.equal(b.book_price, 170000); assert.ok(b.prices.tiers.length && b.prices.month > 0);
});

test('kitob buyurtmasi: egasiga chiqadi, qayta yuborilsa yangilanadi, markaz arizasiga aralashmaydi', async () => {
  assert.equal((await order({ books: [] })).status, 400); assert.equal((await order({ books: ['C9, 7-qism'] })).status, 400); assert.equal((await order({ phone: '12' })).status, 400); assert.equal((await order({ person: 'A' })).status, 400);
  assert.equal((await order()).status, 201); assert.equal((await order({ books: ['B2, 2-qism'] })).status, 200);
  assert.equal((await t.call('POST', '/api/public/request', { body: { kind: 'center', name: 'Bilim', person: 'Aziza Olimova', phone: '901112233', students: 40 } })).status, 201);
  const l = (await t.call('GET', '/api/owner/requests', { token: own })).data.rows; assert.equal(l.length, 2); const k = l.find((x) => x.kind === 'book'); assert.equal(k.name, 'B2, 2-qism'); assert.equal(k.students, null);
});

test("profildagi QR skaner uchun sayt manzili, mustaqil o'quvchi belgisi", async () => {
  const s = (await t.call('GET', '/api/auth/setup-status')).data; assert.equal(s.site, 'namuna.uz'); assert.equal(typeof s.web, 'boolean');
  const solo = (await t.call('POST', '/api/solo/register', { body: { full_name: 'Bobur Aliyev', phone: '907776655', password: 'parol123' } })).data; assert.equal((await t.call('GET', '/api/mocks', { token: solo.token })).data.me.solo, true);
});

test("sinovi tugagan o'quvchi: raqami va necha oyligi egasiga boradi, CRM manzili bo'lsa unga ham", async () => {
  const R = require('../lib/orgRequest'), sent = []; process.env.CRM_URL = 'https://crm.namuna.uz/lid'; process.env.CRM_TOKEN = 'sinov';
  R.setFetch(async (url, o) => { sent.push({ url, auth: o.headers.Authorization, b: JSON.parse(o.body) }); return { ok: true, status: 200 }; });
  const s = (await t.call('POST', '/api/solo/register', { body: { full_name: 'Malika Karimova', phone: '901231212', password: 'parol123' } })).data, id = s.user.id || s.user._id;
  const O = require('../lib/org'); await O.run('solo', () => H.User.updateOne({ _id: id }, { $set: { subscription_end_date: new Date(Date.now() - 864e5) } }));
  let a = await t.call('GET', '/api/solo/ask', { token: s.token }); assert.equal(a.status, 200); assert.equal(a.data.phone, '998901231212'); assert.equal(a.data.sent, null);
  for (const b of [{ phone: '12', months: 3 }, { phone: '901231212', months: 5 }, { phone: '901231212' }]) assert.equal((await t.call('POST', '/api/solo/ask', { token: s.token, body: b })).status, 400);
  a = await t.call('POST', '/api/solo/ask', { token: s.token, body: { phone: '+998 93 555 44 33', months: 3, when: 'kechqurun' } }); assert.equal(a.status, 201); assert.deepEqual(a.data.sent, { phone: '998935554433', months: 3, when: 'kechqurun' });
  assert.equal((await t.call('POST', '/api/solo/ask', { token: s.token, body: { phone: '935554433', months: 6 } })).status, 200); // o'zgartirdi: bitta ariza qoladi
  const l = (await t.call('GET', '/api/owner/requests', { token: own })).data, r = l.rows.filter((x) => x.kind === 'solo'); assert.equal(r.length, 1); assert.equal(r[0].months, 6); assert.equal(r[0].name, 'Malika Karimova'); assert.equal(String(r[0].user), String(id)); assert.ok(l.prices[30] > 0 && l.prices[90] > 0);
  assert.equal(sent.length, 2); assert.equal(sent[1].url, 'https://crm.namuna.uz/lid'); assert.equal(sent[1].auth, 'Bearer sinov'); assert.equal(sent[1].b.months, 6); assert.equal(sent[1].b.phone, '+998935554433');
  // to'lov kiritilsa dars ochiladi va ariza yopiladi
  assert.equal((await t.call('POST', `/api/owner/solo/${id}/pay`, { token: own, body: { days: 180, method: 'card', amount: 250000 } })).status, 200);
  assert.equal((await t.call('GET', '/api/owner/requests', { token: own })).data.rows.find((x) => x.kind === 'solo').status, 'opened'); assert.equal((await t.call('GET', '/api/solo/ask', { token: s.token })).data.sent, null);
  // CRM ishlamasa ham ariza saqlanadi; markaz o'quvchisi bu yo'ldan foydalana olmaydi
  R.setFetch(async () => { throw new Error('ulanmadi'); }); assert.equal((await t.call('POST', '/api/solo/ask', { token: s.token, body: { phone: '935554433', months: 1 } })).status, 201);
  await t.makeStudent('Markaz Bolasi'); const m = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Markaz Bolasi', password: 'pass1234' } })).data.token; assert.equal((await t.call('POST', '/api/solo/ask', { token: m, body: { phone: '935554433', months: 1 } })).status, 409);
  delete process.env.CRM_URL; delete process.env.CRM_TOKEN;
});
