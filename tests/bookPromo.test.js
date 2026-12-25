/** Kitobdagi QR chegirmasi: raqamga yoziladi, birinchi oyga, bir marta */
process.env.PUBLIC_URL = 'https://namuna.uz/';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
Object.assign(process.env, { PAYME_MERCHANT_ID: 'kassa1', PAYME_KEY: 'sinov-kaliti' });
const H = require('./helpers');
const P = require('../lib/platform');
const orders = require('../lib/pay/orders');
const BookLead = require('../models/BookLead');
const { PayOrder } = require('../models/PayOrder');
let t, own, n = 0;
before(async () => { t = await H.setup(); own = await t.makeAdmin('Bosh Egasi'); await P.boot(); });
after(async () => { await t.teardown(); });
const scan = (phone, x = {}) => t.call('POST', '/api/public/kitob', { body: { name: 'Aziza Olimova', phone, ...x } });
const reg = async (phone) => (await t.call('POST', '/api/solo/register', { body: { full_name: 'Aziza Olimova', phone, password: 'parol123' } })).data;
const newPhone = () => `90${7000000 + ++n}`;
const price = async (u) => (await t.call('GET', '/api/solo/price', { token: u.token })).data.first;
const buy = async (u, days = 30) => { const r = await t.call('POST', '/api/pay/solo', { token: u.token, body: { days } }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
const report = async () => (await t.call('GET', '/api/owner/kitob', { token: own })).data;
const set = (s) => t.call('PUT', '/api/owner/settings', { token: own, body: { settings: s } });

test('sahifa ochiladi, manzil o\'zgarmaydi', async () => {
  const r = await fetch(`${t.base}/kitob`); assert.equal(r.status, 200); assert.match(await r.text(), /Chegirmani oling/);
  const s = await fetch(`${t.base}/kitob/`, { redirect: 'manual' }); assert.equal(s.status, 301); assert.equal(s.headers.get('location'), '/kitob');
  for (const p of ['/kitob.js', '/kitob.css']) assert.equal((await fetch(t.base + p)).status, 200);
  assert.deepEqual((await t.call('GET', '/api/public/kitob')).data, { first: 29000, month: 49000, trial_days: 3, play: '' });
});
test("noto'g'ri ism yoki raqam o'tmaydi; qayta yozilsa bitta yozuv; javob raqam borligini bildirmaydi", async () => {
  const ph = newPhone(); assert.equal((await scan(ph, { name: 'Aziza' })).status, 400); assert.equal((await scan('12')).status, 400);
  const a = await scan(ph), b = await scan(`+998 ${ph}`); assert.equal(a.status, 200); assert.deepEqual(a.data, b.data); assert.equal(await BookLead.countDocuments({ phone: `998${ph}` }), 1);
  assert.equal((await scan(newPhone(), { website: 'robot' })).status, 200); assert.equal(await BookLead.countDocuments(), 1);
});
test('QR dan kelgan birinchi oyni arzon oladi, keyin oddiy narx; kelmagan oddiy narxda', async () => {
  const ph = newPhone(); await scan(ph); const u = await reg(ph), x = await reg(newPhone());
  assert.equal(await price(u), 29000); assert.equal(await price(x), null); assert.equal((await buy(x)).amount, 49000); assert.equal((await buy(u, 90)).amount, 129000);
  const a = await buy(u), b = await buy(u); assert.equal(a.amount, 29000); assert.equal(b.amount, 29000);
  assert.ok((await orders.check(a.no)).order); await orders.paid(a.no, 'payme'); await orders.paid(a.no, 'payme');
  assert.equal((await orders.check(b.no)).why, 'old'); assert.equal(await price(u), null); assert.equal((await buy(u)).amount, 49000); // ikkinchi arzon buyurtma o'tmaydi
  await scan(ph); assert.equal(await price(u), null); // qayta skanerlash yordam bermaydi
  const d = await report(), r = d.rows.find((y) => y.phone === `998${ph}`); assert.equal(r.state, 'paid'); assert.equal(r.promo, false); assert.equal(d.paid, 1); assert.equal(d.opened, 1);
  assert.equal(await orders.refund(a.no), true); assert.equal(await price(u), 29000); // pul qaytsa chegirma ham qaytadi
});
test("avval ro'yxatdan o'tib keyin skanerlasa ham ishlaydi; to'lagan odamga ishlamaydi", async () => {
  const p1 = newPhone(), a = await reg(p1); assert.equal(await price(a), null); await scan(p1); assert.equal(await price(a), 29000);
  const p2 = newPhone(), b = await reg(p2); await orders.paid((await buy(b)).no, 'click'); await scan(p2); assert.equal(await price(b), null);
});
test("egasi qo'lda to'lov kiritsa ham arzon narx chiqadi va bir marta ishlaydi", async () => {
  const ph = newPhone(); await scan(ph); const u = await reg(ph), id = u.user.id || u.user._id;
  let s = (await t.call('GET', '/api/owner/solo', { token: own })).data; assert.equal(s.first, 29000); assert.equal(s.rows.find((r) => String(r.id) === String(id)).promo, true);
  await t.call('POST', '/api/solo/ask', { token: u.token, body: { phone: ph, months: 1 } }); assert.equal((await t.call('GET', '/api/owner/requests', { token: own })).data.rows.find((r) => String(r.user) === String(id)).promo, true);
  assert.equal((await t.call('POST', `/api/owner/solo/${id}/pay`, { token: own, body: { days: 30, method: 'cash' } })).status, 200);
  const pay = await require('../models/OrgPay').findOne({ user: id }).lean(); assert.equal(pay.amount, 29000); assert.equal(pay.promo, true);
  s = (await t.call('GET', '/api/owner/solo', { token: own })).data; assert.equal(s.rows.find((r) => String(r.id) === String(id)).promo, false);
});
test("egasi narxni o'zgartiradi yoki o'chiradi; oddiy narxdan qimmat bo'lsa chegirma chiqmaydi", async () => {
  const ph = newPhone(); await scan(ph); const u = await reg(ph);
  await set({ book_first: 19000 }); assert.equal(await price(u), 19000);
  await set({ book_first: 60000 }); assert.equal(await price(u), null); await set({ book_first: 29000, book_promo: false }); assert.equal(await price(u), null);
  assert.equal((await t.call('GET', '/api/public/kitob')).data.first, null); assert.equal((await scan(newPhone())).status, 409); assert.equal((await fetch(`${t.base}/kitob`)).status, 200);
  await set({ book_promo: true }); assert.equal(await price(u), 29000);
});
test("hisobot faqat egasiga; markaz o'quvchisiga narx berilmaydi; vaqtinchalik manzil bosishga tayyor emas", async () => {
  const u = await reg(newPhone()); assert.equal((await t.call('GET', '/api/owner/kitob', { token: u.token })).status, 403); assert.equal((await t.call('GET', '/api/owner/kitob')).status, 401);
  await t.makeStudent('Markaz Bolasi'); const m = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Markaz Bolasi', password: 'pass1234' } })).data.token; assert.equal((await t.call('GET', '/api/solo/price', { token: m })).status, 409);
  let d = await report(); assert.equal(d.url, 'https://namuna.uz/kitob'); assert.equal(d.ready, true);
  for (const x of ['http://namuna.uz', 'https://enzo.onrender.com', 'https://10.0.0.5', '']) { process.env.PUBLIC_URL = x; d = await report(); assert.equal(d.ready, false, x); } process.env.PUBLIC_URL = 'https://namuna.uz/';
});
test("hisob o'chirilsa raqam ro'yxatdan ham o'chadi", async () => {
  const ph = newPhone(); await scan(ph); const u = await reg(ph); assert.equal((await t.call('POST', '/api/auth/delete-account', { token: u.token, body: { password: 'parol123' } })).status, 200);
  assert.equal(await BookLead.countDocuments({ phone: `998${ph}` }), 0); assert.ok(await PayOrder.countDocuments() > 0);
});
