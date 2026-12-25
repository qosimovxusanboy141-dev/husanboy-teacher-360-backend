/** Onlayn to'lov: Payme va Click serverimizga yuboradigan so'rovlar (rasmiy hujjatdagi ketma-ketlik va xato kodlari bo'yicha) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
Object.assign(process.env, { PAYME_MERCHANT_ID: 'kassa1', PAYME_KEY: 'sinov-kaliti', CLICK_SERVICE_ID: '777', CLICK_MERCHANT_ID: '888', CLICK_SECRET_KEY: 'maxfiy' });
const H = require('./helpers');
const D = require('../lib/dayStatus');
const O = require('../lib/org');
const P = require('../lib/platform');
const Org = require('../models/Org');
const OrgPay = require('../models/OrgPay');
const { PayOrder, PayTx } = require('../models/PayOrder');
const { User } = H;
const today = D.tashkentNow().date, day = (n) => D.addDays(today, n);
let t, own, n = 0;
before(async () => { t = await H.setup(); own = await t.makeAdmin('Bosh Egasi'); await P.boot(); });
after(async () => { await t.teardown(); });

const sign = (id) => require('jsonwebtoken').sign({ id, pin: true }, process.env.JWT_SECRET, { expiresIn: '1h' });
async function center(x = {}) { const r = await t.call('POST', '/api/owner/orgs', { token: own, body: { kind: 'center', name: `Markaz ${++n}`, head_name: 'Nihol Rahbar', phone: `90${2220000 + n}`, seats: 10, days: 1, ...x } }); assert.equal(r.status, 201); const id = r.data.org.id; return { id, head: sign((await O.run(id, () => User.findOne({ role: 'admin' }).select('_id').lean()))._id) }; }
const order = async (c, b = { seats: 10, days: 30 }) => { const r = await t.call('POST', '/api/pay/org', { token: c.head, body: b }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
const rpc = async (method, params, key = 'sinov-kaliti') => (await (await fetch(`${t.base}/api/pay/payme`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`Paycom:${key}`).toString('base64')}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 5, method, params }) })).json());
const until = async (c) => P.local((await Org.findById(c.id).lean()).paid_until);
let tx = 0; const newId = () => `payme-${++tx}`;

test("sahifa: buyurtma, havolalar, to'lov tizimlari", async () => {
  const c = await center(), o = await order(c); assert.equal(o.amount, 150000); assert.match(o.url, /\/pay\/[\w-]{20,}$/);
  const i = (await t.call('GET', `/api/pay/order/${o.url.split('/').pop()}`)).data; assert.equal(i.state, 'new'); assert.deepEqual(i.providers.map((p) => p.id), ['payme', 'click']);
  const link = Buffer.from(i.providers[0].url.split('/').pop(), 'base64').toString(); assert.match(link, new RegExp(`^m=kassa1;ac.order=${o.no};a=15000000;l=uz;c=http`)); assert.match(i.providers[1].url, new RegExp(`service_id=777&merchant_id=888&amount=150000.00&transaction_param=${o.no}`));
  assert.equal((await t.call('GET', '/api/pay/order/yoq')).status, 404); assert.equal((await fetch(`${t.base}/pay/${o.url.split('/').pop()}`)).status, 200);
  assert.equal((await t.call('POST', '/api/pay/client/' + c.id, { token: c.head, body: { seats: 10 } })).status, 403); assert.equal((await t.call('POST', '/api/pay/client/' + c.id, { token: own, body: { seats: 10, days: 30 } })).status, 201);
});

test('Payme: tekshirish, yaratish, to\'lash, takror so\'rov; muddat bir marta ochiladi', async () => {
  const c = await center(), o = await order(c), acc = { order: String(o.no) }, id = newId(), amount = 15000000;
  assert.equal((await rpc('CheckPerformTransaction', { amount, account: acc }, 'xato')).error.code, -32504); assert.equal((await rpc('Nimadir', {})).error.code, -32601);
  assert.equal((await rpc('CheckPerformTransaction', { amount: 100, account: acc })).error.code, -31001); const w = (await rpc('CheckPerformTransaction', { amount, account: { order: '999999' } })).error; assert.equal(w.code, -31050); assert.equal(w.data, 'order'); assert.ok(w.message.uz && w.message.ru && w.message.en);
  assert.deepEqual((await rpc('CheckPerformTransaction', { amount, account: acc })).result, { allow: true });
  const a = (await rpc('CreateTransaction', { id, time: Date.now(), amount, account: acc })).result; assert.equal(a.state, 1); assert.deepEqual((await rpc('CreateTransaction', { id, time: Date.now(), amount, account: acc })).result, a);
  assert.equal((await rpc('CreateTransaction', { id: newId(), time: Date.now(), amount, account: acc })).error.code, -31052); // boshqa to'lov boshlangan
  assert.equal((await rpc('PerformTransaction', { id: 'yoq' })).error.code, -31003);
  const two = await Promise.all([rpc('PerformTransaction', { id }), rpc('PerformTransaction', { id })]); for (const r of two) assert.equal(r.result.state, 2); assert.equal(two[0].result.perform_time, two[1].result.perform_time);
  assert.equal(await until(c), day(30)); assert.equal(await OrgPay.countDocuments({ org: c.id }), 1); const p = await OrgPay.findOne({ org: c.id }).lean(); assert.deepEqual([p.method, p.provider, p.amount, p.order], ['online', 'payme', 150000, o.no]); // sinov kunidan keyin 30 kun
  const k = (await rpc('CheckTransaction', { id })).result; assert.equal(k.state, 2); assert.equal(k.create_time, a.create_time); assert.equal(k.cancel_time, 0); assert.equal(k.reason, null);
  assert.equal((await rpc('CheckPerformTransaction', { amount, account: acc })).error.code, -31051); const s = (await rpc('GetStatement', { from: Date.now() - 60000, to: Date.now() + 1000 })).result.transactions.find((x) => x.id === id); assert.equal(s.amount, amount); assert.equal(s.account.order, String(o.no));
  assert.equal((await t.call('GET', `/api/pay/order/${o.url.split('/').pop()}`)).data.state, 'paid');
});

test('Payme: bekor qilish (to\'lovdan oldin va keyin), 12 soatdan eski to\'lov', async () => {
  const c = await center(), o = await order(c), acc = { order: o.no }, amount = 15000000; let id = newId();
  await rpc('CreateTransaction', { id, time: 1, amount, account: acc }); const x = (await rpc('CancelTransaction', { id, reason: 3 })).result; assert.equal(x.state, -1); assert.deepEqual((await rpc('CancelTransaction', { id, reason: 3 })).result, x); assert.equal((await rpc('PerformTransaction', { id })).error.code, -31008); assert.equal((await rpc('CheckTransaction', { id })).result.reason, 3);
  id = newId(); await rpc('CreateTransaction', { id, time: 2, amount, account: acc }); await PayTx.updateOne({ ext_id: id }, { $set: { create_time: Date.now() - 43200001 } }); assert.equal((await rpc('PerformTransaction', { id })).error.code, -31008); assert.deepEqual([(await rpc('CheckTransaction', { id })).result.state, (await rpc('CheckTransaction', { id })).result.reason], [-1, 4]);
  id = newId(); await rpc('CreateTransaction', { id, time: 3, amount, account: acc }); assert.equal((await rpc('PerformTransaction', { id })).result.state, 2); assert.equal(await until(c), day(30));
  assert.equal((await rpc('CancelTransaction', { id, reason: 5 })).result.state, -2); assert.equal(await until(c), today); // pul qaytdi: muddat oldingi holatida
  // keyin yana to'lov tushgan bo'lsa, eskisini qaytarib bo'lmaydi
  const o1 = await order(c), i1 = newId(); await rpc('CreateTransaction', { id: i1, time: 4, amount, account: { order: o1.no } }); await rpc('PerformTransaction', { id: i1 }); await t.call('POST', `/api/owner/orgs/${c.id}/pay`, { token: own, body: { seats: 10, days: 10, method: 'cash' } }); assert.equal((await rpc('CancelTransaction', { id: i1, reason: 5 })).error.code, -31007);
});

const click = async (path, b) => (await (await fetch(`${t.base}/api/pay/click/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(b) })).json());
const csign = (b, prep) => crypto.createHash('md5').update(`${b.click_trans_id}${b.service_id}maxfiy${b.merchant_trans_id}${prep ?? ''}${b.amount}${b.action}${b.sign_time}`).digest('hex');
const creq = (o, x = {}) => { const b = { click_trans_id: String(9000 + ++tx), service_id: '777', click_paydoc_id: '1', merchant_trans_id: String(o.no), amount: '150000', action: '0', error: '0', error_note: 'Success', sign_time: '2026-12-24 21:00:00', ...x }; return { ...b, sign_string: csign(b) }; };
const cdone = (b, x = {}) => { const d = { ...b, action: '1', merchant_prepare_id: b.merchant_trans_id, ...x }; return { ...d, sign_string: csign(d, d.merchant_prepare_id) }; };

test('Click: Prepare va Complete, imzo, summa, takror, bekor', async () => {
  const c = await center(), o = await order(c), b = creq(o);
  assert.equal((await click('prepare', { ...b, sign_string: 'xato' })).error, -1); assert.equal((await click('prepare', creq(o, { amount: '100' }))).error, -2); assert.equal((await click('prepare', creq({ no: 999999 }))).error, -5); assert.equal((await click('prepare', { click_trans_id: '1' })).error, -8); assert.equal((await click('prepare', creq(o, { action: '1' }))).error, -3);
  const p = await click('prepare', b); assert.deepEqual([p.error, p.merchant_prepare_id, p.click_trans_id], [0, o.no, Number(b.click_trans_id)]);
  assert.equal((await click('complete', cdone({ ...b, click_trans_id: '55' }))).error, -6); assert.equal((await click('complete', { ...cdone(b), sign_string: 'x' })).error, -1);
  const two = await Promise.all([click('complete', cdone(b)), click('complete', cdone(b))]); assert.deepEqual(two.map((r) => r.error).sort((x, y) => x - y), [-4, 0]); assert.equal(await until(c), day(30)); assert.equal(await OrgPay.countDocuments({ org: c.id }), 1);
  assert.equal((await click('prepare', creq(o))).error, -4);
  const o2 = await order(c), b2 = creq(o2); await click('prepare', b2); assert.equal((await click('complete', cdone(b2, { error: '-5017' }))).error, -9); assert.equal((await click('complete', cdone(b2))).error, -9); assert.equal(await until(c), day(30)); // pul yechilmadi
});

test("bitta buyurtma ikki tizimda: ikkinchisidan pul olinmaydi; narx o'zgarsa eski buyurtma ishlamaydi", async () => {
  const c = await center(), o = await order(c), id = newId(), b = creq(o);
  await rpc('CreateTransaction', { id, time: 5, amount: 15000000, account: { order: o.no } }); assert.equal((await click('prepare', b)).error, 0); assert.equal((await click('complete', cdone(b))).error, 0);
  assert.equal((await rpc('PerformTransaction', { id })).error.code, -31008); assert.equal((await rpc('CheckTransaction', { id })).result.state, -1); assert.equal(await OrgPay.countDocuments({ org: c.id }), 1);
  const o2 = await order(c); await t.call('PATCH', `/api/owner/orgs/${c.id}`, { token: own, body: { price: 20000 } }); assert.equal((await rpc('CheckPerformTransaction', { amount: 15000000, account: { order: o2.no } })).error.code, -31050); assert.equal((await t.call('GET', `/api/pay/order/${o2.url.split('/').pop()}`)).data.state, 'old');
  const o3 = await order(c); await PayOrder.updateOne({ no: o3.no }, { $set: { expires_at: new Date(Date.now() - 1) } }); assert.equal((await click('prepare', creq(o3, { amount: '200000' }))).error, -9);
  await t.call('POST', `/api/owner/orgs/${c.id}/close`, { token: own }); assert.equal((await t.call('POST', '/api/pay/org', { token: c.head, body: { seats: 10, days: 30 } })).status, 409); // egasi yopgan markaz o'zi to'lab ocholmaydi
});

test("mustaqil o'quvchi onlayn to'laydi; muddati tugagan markaz rahbari ham to'lay oladi", async () => {
  const r = (await t.call('POST', '/api/solo/register', { body: { full_name: 'Onlayn Bola', phone: '903330001', password: 'parol123' } })).data;
  const o = (await t.call('POST', '/api/pay/solo', { token: r.token, body: { days: 90 } })).data; assert.equal(o.amount, 129000); assert.equal((await t.call('POST', '/api/pay/solo', { token: r.token, body: { days: 45 } })).status, 400);
  const id = newId(); await rpc('CreateTransaction', { id, time: 6, amount: 12900000, account: { order: o.no } }); await rpc('PerformTransaction', { id }); const u = (await t.call('GET', '/api/auth/me', { token: r.token })).data.user; assert.equal(P.local(u.subscription_end_date), day(2 + 90)); assert.equal(u.subscription.on_trial, false);
  const c = await center(); await Org.updateOne({ _id: c.id }, { $set: { paid_until: P.endOfLocalDay(day(-20)) } }); P.forget(c.id); assert.equal((await t.call('GET', '/api/admin/students', { token: c.head })).status, 403);
  const o2 = await order(c), b = creq(o2); await click('prepare', b); await click('complete', cdone(b)); assert.equal(await until(c), day(29)); assert.equal((await t.call('GET', '/api/admin/students', { token: c.head })).status, 200);
});
