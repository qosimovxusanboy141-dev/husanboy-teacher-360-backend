const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const DayScore = require('../models/DayScore');
let t, admin, a, b, U;
const login = async (n) => (await t.call('POST', '/api/auth/login', { body: { full_name: n, password: 'pass1234' } })).data.token;
before(async () => {
  t = await H.setup(); admin = await t.makeAdmin();
  await t.makeStudent('Lola Nazarova'); await t.makeStudent('Bobur Aliyev');
  U = Object.fromEntries((await H.User.find({ role: 'student' }).lean()).map((u) => [u.full_name.split(' ')[0], u]));
  a = await login('Lola Nazarova'); b = await login('Bobur Aliyev');
  const D = require('../lib/dayStatus');
  await DayScore.create({ user: U.Lola._id, date: D.tashkentNow().date, day: 12, score: 94, acc: 94, sec: 200, group_name: '1-guruh' });
  await DayScore.create({ user: U.Lola._id, date: D.tashkentNow().date, day: 11, score: 40, acc: 40, sec: 200, group_name: '1-guruh' });
});
after(async () => { await t.teardown(); });

test("faqat haqiqiy natija ulashiladi, reaksiya, yashirish, ota-ona o'chirsa ko'rinmaydi", async () => {
  const c = await t.call('GET', '/api/feed/candidates', { token: a });
  assert.equal(c.status, 200);
  assert.deepEqual(c.data.items.map((x) => x.title), ['12-kun natijasi']); // 40 ball — ko'rsatilmaydi
  assert.equal((await t.call('POST', '/api/feed/share', { token: a, body: { key: 'ds:2020-01-01:5', value: 100 } })).status, 404);
  const s = await t.call('POST', '/api/feed/share', { token: a, body: { key: c.data.items[0].key } });
  assert.equal(s.status, 201); assert.equal(s.data.item.value, 94); assert.equal(s.data.item.name, 'Lola Nazarova');
  assert.equal((await t.call('POST', '/api/feed/share', { token: a, body: { key: c.data.items[0].key } })).status, 409);
  const id = s.data.item.id;
  let r = await t.call('POST', `/api/feed/${id}/react`, { token: b, body: { r: 'fire' } });
  assert.equal(r.data.item.counts.fire, 1); assert.equal(r.data.item.mine, 'fire');
  r = await t.call('POST', `/api/feed/${id}/react`, { token: b, body: { r: 'star' } });
  assert.equal(r.data.item.counts.fire, 0); assert.equal(r.data.item.counts.star, 1);
  assert.equal((await t.call('POST', `/api/feed/${id}/react`, { token: b, body: { r: 'lol' } })).status, 400);
  assert.equal((await t.call('GET', '/api/feed', { token: b })).data.items.length, 1);
  assert.equal((await t.call('POST', `/api/feed/${id}/hide`, { token: b })).status, 403);
  assert.equal((await t.call('POST', `/api/feed/${id}/hide`, { token: admin })).status, 200);
  assert.equal((await t.call('GET', '/api/feed', { token: b })).data.items.length, 0);
  await t.call('POST', `/api/feed/${id}/hide`, { token: admin, body: { hidden: false } });
  await H.User.updateOne({ _id: U.Lola._id }, { $set: { share_off: true } });
  assert.equal((await t.call('GET', '/api/feed', { token: b })).data.items.length, 0);
  assert.equal((await t.call('POST', '/api/feed/share', { token: a, body: { key: 'x' } })).status, 403);
  await H.User.updateOne({ _id: U.Lola._id }, { $set: { share_off: false } });
  assert.equal((await t.call('DELETE', `/api/feed/${id}`, { token: b })).status, 404);
  assert.equal((await t.call('DELETE', `/api/feed/${id}`, { token: a })).status, 200);
});
