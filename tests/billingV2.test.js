const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const D = require('../lib/dayStatus');
const User = require('../models/User');
let t, admin, s1, adm2, par, tch;
const today = D.tashkentNow().date;
const P = (id, path, body, tok = admin) => t.call('POST', `/api/billing/students/${id}/${path}`, { token: tok, body });
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Tolov Ikki', password: 'pass1234', group_name: '1-guruh' } })).data;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 919 19 19', code, password: 'ota123456' } })).data.token;
  assert.equal((await t.call('POST', '/api/staff/administrators', { token: admin, body: { full_name: 'Kassa Opa', phone: '90 919 19 19', password: 'kassa123' } })).status, 201);
  adm2 = await t.withPin((await t.call('POST', '/api/auth/login', { body: { phone: '909191919', password: 'kassa123' } })).data.token, '5678');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Tolov Ustoz', password: 'pass12345', phone: '90 929 29 29', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '909292929', password: 'pass12345' } })).data.token;
});
after(async () => { await t.teardown(); });

test("yangi o'quvchi: 3 kun sinov, muhlatsiz", async () => {
  const u = await User.findById(s1.user.id).lean();
  assert.equal(u.on_trial, true);
  assert.equal(D.tashkentNow(u.subscription_end_date).date, D.addDays(today, 2));
});

test("to'lov: boshlanish + kunlar, tushum davr oyiga, qisman to'lov qarz, ustma-ust to'lov yo'q, administrator kiritadi", async () => {
  assert.equal((await P(s1.user.id, 'pay', { days: 30, amount: 1 }, tch)).status, 403);
  await t.call('PATCH', `/api/billing/students/${s1.user.id}/fee`, { token: admin, body: { monthly_fee: 300000 } });
  assert.equal((await t.call('PATCH', `/api/billing/students/${s1.user.id}/fee`, { token: adm2, body: { monthly_fee: 1 } })).status, 403);
  assert.equal((await P(s1.user.id, 'pay', { start: today, days: 40, amount: 1 }, adm2)).status, 400);
  const r = await P(s1.user.id, 'pay', { start: today, days: 30, amount: 200000, method: 'card' }, adm2);
  assert.equal(r.status, 200); assert.equal(r.data.row.debt, 100000); assert.equal(r.data.row.paid_until, D.addDays(today, 29));
  assert.equal((await P(s1.user.id, 'pay', { start: D.addDays(today, 10), days: 30, amount: 300000 }, adm2)).status, 409); // ustma-ust
  // qarz: 120 ming ko'p
  assert.equal((await P(s1.user.id, 'debt', { amount: 120000 }, adm2)).status, 400);
  await new Promise((r2) => setTimeout(r2, 50));
  const u = await User.findById(s1.user.id); u.payments.forEach((p) => { p.recorded_at = new Date(Date.now() - 60000); }); await u.save();
  const d = await P(s1.user.id, 'debt', { amount: 100000, method: 'cash' }, adm2);
  assert.equal(d.status, 200); assert.equal(d.data.row.debt, 0);
  const m = (await t.call('GET', `/api/billing/month?m=${today.slice(0, 7)}`, { token: admin })).data;
  const row = m.rows.find((x) => x.full_name === 'Tolov Ikki');
  assert.equal(row.paid, 300000); assert.equal(row.state, 'paid'); assert.equal(m.by_method.card, 200000); assert.equal(m.by_method.cash, 100000);
  assert.equal((await t.call('GET', '/api/billing/month', { token: adm2 })).status, 403);
  const cash = (await t.call('GET', '/api/billing/cash', { token: adm2 })).data; assert.equal(cash.total, 300000);
  // ota-ona to'lovni va qarz holatini ko'radi
  assert.ok((await t.call('GET', '/api/events', { token: par })).data.events.some((e) => e.type === 'payment' && /qarz/.test(e.body)));
});

test("muhlat: darslar ochiq, keyingi to'lov asl muddatdan; muzlatish va tuzatish faqat rahbarda; bekor qilish", async () => {
  const s = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Muhlat Bola', password: 'pass1234', group_name: '1-guruh' } })).data;
  const id = s.user.id;
  await P(id, 'pay', { start: D.addDays(today, -40), days: 30, amount: 300000 });
  let u = await User.findById(id); u.payments.forEach((p) => { p.recorded_at = new Date(Date.now() - 2 * 86400000); }); await u.save();
  assert.equal((await P(id, 'extend', { until: D.addDays(today, 5) }, adm2)).status, 400); // sababsiz
  const e = await P(id, 'extend', { until: D.addDays(today, 5), reason: 'Ota-onasi safarda' }, adm2);
  assert.equal(e.status, 200); assert.equal(e.data.row.status, 'extended');
  assert.equal((await t.call('GET', '/api/student/course', { token: s.token })).status, 200);
  assert.equal(e.data.row.suggest_start, D.addDays(today, -10)); // asl muddatdan
  assert.equal((await P(id, 'freeze', { days: 5, reason: 'kasal' }, adm2)).status, 403);
  assert.equal((await P(id, 'fix-end', { end_date: today, reason: 'x' }, adm2)).status, 403);
  const p = await P(id, 'pay', { days: 30, amount: 300000 }, adm2);
  assert.equal(p.data.row.paid_until, D.addDays(today, 19)); assert.equal(p.data.row.extension_until, null);
  const c = await P(id, 'cancel', {}, adm2);
  assert.equal(c.status, 200); assert.equal(c.data.row.paid_until, D.addDays(today, -11)); assert.equal(c.data.row.extension_until, D.addDays(today, 5));
  // eski ilovadagi «Muzlatish»: endi rostdan muzlaydi — darslar yopiladi, muddat qaytgan kuni suriladi (batafsil: pause.test.js)
  assert.equal((await P(id, 'freeze', { days: 5, reason: 'kasal' })).status, 400); // 7 kundan qisqasi yo'q
  const f = await P(id, 'freeze', { days: 7, reason: 'kasal' });
  assert.equal(f.status, 200); assert.equal(f.data.row.paused, 'frozen'); assert.equal(f.data.row.pause.until, D.addDays(today, 7));
  assert.equal(f.data.row.paid_until, D.addDays(today, -11)); // hali surilmagan
  assert.ok(['paid', 'soon', 'extended', 'late', 'blocked'].includes(f.data.row.status)); // eski ilova biladigan holat
  assert.equal((await P(id, 'pay', { days: 30, amount: 300000 }, adm2)).status, 409); // avval «Qaytdi»
  assert.equal((await t.call('GET', '/api/student/course', { token: s.token })).status, 403);
});

test("oy yopilishi: snapshot saqlanadi, keyingi o'zgarishlar eski hisobotni o'zgartirmaydi; Excel; sozlamalar", async () => {
  const C = require('../controllers/billingController');
  const m = today.slice(0, 7);
  await C.MonthReport.deleteMany({});
  await C.MonthReport.create({ month: '2020-01', data: { month: '2020-01', expected: 5, collected: 5, debt: 0, cash_in: 5, counts: { paid: 1, debt: 0, unpaid: 0, extended: 0 }, by_method: { cash: 5, card: 0, transfer: 0 }, by_user: {}, groups: [], rows: [] }, closed_at: new Date() });
  const old = (await t.call('GET', '/api/billing/month?m=2020-01', { token: admin })).data; assert.equal(old.closed, true); assert.equal(old.collected, 5);
  const ms = (await t.call('GET', '/api/billing/months', { token: admin })).data.months; assert.ok(ms.includes(m) && ms.includes('2020-01'));
  const x = await fetch(`${t.base}/api/billing/month.xlsx?m=${m}`, { headers: { authorization: `Bearer ${admin}` } }); assert.equal(x.status, 200);
  assert.equal((await t.call('PATCH', '/api/billing/settings', { token: admin, body: { grace_days: 99 } })).status, 400);
  const st = (await t.call('PATCH', '/api/billing/settings', { token: admin, body: { grace_days: 3 } })).data.settings; assert.equal(st.grace_days, 3);
  await t.call('PATCH', '/api/billing/settings', { token: admin, body: { grace_days: 5 } });
});
