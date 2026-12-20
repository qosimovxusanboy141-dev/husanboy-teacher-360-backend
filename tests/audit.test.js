const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, tch;
const wait = () => new Promise((r) => setTimeout(r, 150));
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Tarix Bir', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Tarix Ustoz', password: 'pass12345', phone: '90 343 43 43', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '903434343', password: 'pass12345' } })).data.token;
});
after(async () => { await t.teardown(); });

test("amallar tarixi: to'lov, guruh ko'chirish, parol, o'chirish yoziladi; parol qiymati yozilmaydi; faqat rahbar ko'radi", async () => {
  assert.equal((await t.call('PATCH', `/api/billing/students/${s1.user.id}/fee`, { token: admin, body: { monthly_fee: 300000 } })).status, 200);
  await t.call('POST', '/api/admin/groups/move', { token: admin, body: { student_ids: [s1.user.id], to: '2-guruh' } });
  await t.call('POST', '/api/auth/change-password', { token: s1.token, body: { old_password: 'pass1234', new_password: 'yangi12345' } });
  await t.call('PATCH', `/api/billing/students/${s1.user.id}/fee`, { token: admin, body: { monthly_fee: -1 } }); // 4xx -> yozilmaydi
  await wait();
  assert.equal((await t.call('GET', '/api/analytics/audit', { token: tch })).status, 403);
  const log = (await t.call('GET', '/api/analytics/audit', { token: admin })).data.log;
  const pay = log.find((x) => x.kind === 'payment');
  assert.equal(pay.target, 'Tarix Bir'); assert.equal(pay.by, 'Admin Test'); assert.ok(pay.changes.some((c) => c.field === 'Oylik summa' && c.to === '300000'));
  assert.equal(log.filter((x) => x.kind === 'payment').length, 1);
  assert.ok(log.some((x) => x.kind === 'group' && /2-guruh/.test(x.note)));
  const pw = log.find((x) => x.kind === 'password'); assert.ok(pw); assert.doesNotMatch(JSON.stringify(pw), /yangi12345|pass1234/);
  await t.call('DELETE', `/api/admin/students/${s1.user.id}`, { token: admin }); await wait();
  const del = (await t.call('GET', '/api/analytics/audit?kind=student&q=tarix', { token: admin })).data.log;
  assert.ok(del.some((x) => x.action === "O'quvchi o'chirildi" && x.target === 'Tarix Bir'));
});

test("ota-ona to'lovlari: holat, tarix, chek PDF; begona bola — yo'q", async () => {
  const s = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Tolov Bola', password: 'pass1234', group_name: '1-guruh' } })).data;
  const code = (await t.call('POST', `/api/staff/students/${s.user.id}/parent-code`, { token: admin })).data.code;
  const par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 343 43 43', code, password: 'ota123456' } })).data.token;
  const User = require('../models/User');
  await User.updateOne({ _id: s.user.id }, { $set: { monthly_fee: 400000 }, $push: { payments: { kind: 'period', pid: 'abc123def456', paid_at: new Date(), paid_through: new Date(Date.now() + 30 * 864e5), months: 1, amount: 400000, note: 'ichki izoh', by: null } } });
  const r = (await t.call('GET', '/api/parent/payments', { token: par })).data.children[0];
  assert.equal(r.monthly_fee, 400000); assert.equal(r.history.length, 1); assert.equal(r.history[0].amount, 400000);
  assert.doesNotMatch(JSON.stringify(r), /ichki izoh/);
  const pdf = await fetch(`${t.base}/api/parent/payments/${s.user.id}/abc123def456/receipt`, { headers: { authorization: `Bearer ${par}` } });
  assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).slice(0, 4).toString(), '%PDF');
  assert.equal((await fetch(`${t.base}/api/parent/payments/${s1.user.id}/abc123def456/receipt`, { headers: { authorization: `Bearer ${par}` } })).status, 404);
});
