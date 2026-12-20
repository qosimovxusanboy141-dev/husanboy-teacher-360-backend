const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, User } = require('./helpers');

let t;
before(async () => { t = await setup(); });
after(async () => { await t.teardown(); });

test('register/login: ism yagona bo\'lsa ism bilan, takroriy ism ruxsat (ID bilan kiradi), noto\'g\'ri parol 401', async () => {
  const reg = await t.call('POST', '/api/auth/register', { body: { full_name: 'Ali Valiyev', password: 'abcd', group_name: '1-guruh' } });
  assert.equal(reg.status, 201);
  assert.ok(reg.data.token && reg.data.user.legacy_id);
  assert.equal(reg.data.user.password_hash, undefined);

  const ok = await t.call('POST', '/api/auth/login', { body: { full_name: 'ALI valiyev', password: 'abcd' } });
  assert.equal(ok.status, 200);
  const bad = await t.call('POST', '/api/auth/login', { body: { full_name: 'Ali Valiyev', password: 'nope' } });
  assert.equal(bad.status, 401);
  const dup = await t.call('POST', '/api/auth/register', { body: { full_name: '  ali   VALIYEV ', password: 'zzzz', group_name: '1-guruh' } });
  assert.equal(dup.status, 201);
  assert.notEqual(dup.data.user.uid, reg.data.user.uid);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { full_name: 'Ali Valiyev', password: 'abcd' } })).status, 409);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: String(reg.data.user.uid), password: 'abcd' } })).status, 200);
  const badGroup = await t.call('POST', '/api/auth/register', { body: { full_name: 'X Y', password: 'abcd', group_name: 'hack' } });
  assert.equal(badGroup.status, 400);
});

test('token yo\'q -> 401; student admin marshrutiga kira olmaydi -> 403', async () => {
  assert.equal((await t.call('GET', '/api/student/course')).status, 401);
  const s = await t.makeStudent('Guard Student');
  assert.equal((await t.call('GET', '/api/admin/students', { token: s.token })).status, 403);
});

test('obuna + 5 kun muddat tugasa: avtomatik blok + 403; /me va login bloklanganini ko\'rsatadi; admin ochadi (oy oxirigacha, current_day saqlanadi)', async () => {
  const admin = await t.makeAdmin();
  const s = await t.makeStudent('Blocked Kid');
  await User.updateOne({ _id: s.user.id }, { current_day: 2, subscription_end_date: new Date(Date.now() - 6 * 86400000) });

  const lesson = await t.call('GET', '/api/student/course', { token: s.token });
  assert.equal(lesson.status, 403);
  assert.equal(lesson.data.blocked, true);
  assert.equal((await User.findById(s.user.id)).status, 'blocked');

  const me = await t.call('GET', '/api/student/me', { token: s.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.status, 'blocked');
  const login = await t.call('POST', '/api/auth/login', { body: { full_name: 'Blocked Kid', password: 'pass1234' } });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.status, 'blocked');
  assert.equal((await t.call('PUT', '/api/student/course', { token: s.token, body: { state: { cv: 360 } } })).status, 403);

  // Muddat tugagan: blokdan to'g'ridan-to'g'ri ochib bo'lmaydi — to'lov kiritilsa o'zi ochiladi (current_day saqlanadi)
  assert.equal((await t.call('POST', `/api/admin/students/${s.user.legacy_id}/unblock`, { token: admin })).status, 409);
  assert.equal((await t.call('POST', `/api/billing/students/${s.user.id}/pay`, { token: admin, body: { days: 30, amount: 300000 } })).status, 200);
  const u = await User.findById(s.user.id);
  assert.equal(u.status, 'active');
  assert.equal(u.current_day, 2);
  assert.equal(u.payments.length, 1);
  assert.equal((await t.call('GET', '/api/student/course', { token: s.token })).status, 200);
});

test('birinchi admin yaratilishi: legacy_id yo\'q bir nechta foydalanuvchi to\'qnashmaydi (sparse unique)', async () => {
  const a = await t.makeAdmin('NoLegacy A');
  const b = await t.makeAdmin('NoLegacy B');
  assert.ok(a && b);
});

test('admin o\'quvchini o\'chiradi (legacy_id bilan); admin o\'zini o\'chira olmaydi; qayta o\'chirish xatosiz', async () => {
  const admin = await t.makeAdmin('Admin Five');
  const s = await t.makeStudent('Kick Kid');
  assert.equal((await t.call('DELETE', `/api/admin/students/${s.user.legacy_id}`, { token: admin })).status, 200);
  assert.equal(await User.countDocuments({ name_key: 'kick kid' }), 0);
  assert.equal((await t.call('DELETE', `/api/admin/students/${s.user.legacy_id}`, { token: admin })).status, 200);
  const adm = await User.findOne({ name_key: 'admin five' });
  assert.equal((await t.call('DELETE', `/api/admin/students/${adm._id}`, { token: admin })).status, 400);
  // o'chirilgan o'quvchining eski tokeni endi ishlamaydi
  assert.equal((await t.call('GET', '/api/student/me', { token: s.token })).status, 401);
  // ism qayta ro'yxatdan o'tish uchun bo'shaydi
  assert.equal((await t.call('POST', '/api/auth/register', { body: { full_name: 'Kick Kid', password: 'abcd', group_name: '1-guruh' } })).status, 201);
});

test('muddat tugadi, lekin 5 kun ichida: dars ochiq, subscription.state=grace; 5 kundan keyin blok', async () => {
  const s = await t.makeStudent('Grace Kid');
  await User.updateOne({ _id: s.user.id }, { subscription_end_date: new Date(Date.now() - 2 * 86400000), on_trial: false }); // to'lov qilgan o'quvchi (sinovdagiga muhlat yo'q)
  const me = await t.call('GET', '/api/student/me', { token: s.token });
  assert.equal(me.data.user.status, 'active');
  assert.equal(me.data.user.subscription.state, 'grace');
  assert.ok(me.data.user.subscription.grace_days_left >= 3 && me.data.user.subscription.grace_days_left <= 4);
  assert.equal((await t.call('GET', '/api/student/course', { token: s.token })).status, 200);

  await User.updateOne({ _id: s.user.id }, { subscription_end_date: new Date(Date.now() - 5 * 86400000 - 1000) });
  assert.equal((await t.call('GET', '/api/student/course', { token: s.token })).status, 403);
});

test("to'lov (yagona qoida): blokdagi o'quvchi to'lov bilan ochiladi, current_day saqlanadi; talaba o'zi to'lay olmaydi", async () => {
  const admin = await t.makeAdmin('Pay Admin');
  const s = await t.makeStudent('Pay Kid');
  await User.updateOne({ _id: s.user.id }, { subscription_end_date: new Date(Date.now() - 6 * 86400000), status: 'blocked', current_day: 7, on_trial: false });
  assert.equal((await t.call('POST', `/api/billing/students/${s.user.id}/pay`, { token: s.token, body: { days: 30, amount: 1 } })).status, 403);
  assert.equal((await t.call('POST', `/api/admin/students/${s.user.id}/unblock`, { token: admin })).status, 409);
  const p1 = await t.call('POST', `/api/billing/students/${s.user.id}/pay`, { token: admin, body: { days: 30, amount: 300000 } });
  assert.equal(p1.status, 200);
  const u = await User.findById(s.user.id);
  assert.equal(u.status, 'active'); assert.equal(u.current_day, 7); assert.equal(u.payments[0].kind, 'period');
});
