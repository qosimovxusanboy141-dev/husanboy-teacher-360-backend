const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const DayScore = require('../models/DayScore');
const KidsScore = require('../models/KidsScore');
const Honor = require('../models/Honor');
const Ev = require('../models/Event');
const HN = require('../lib/honors');
const D = require('../lib/dayStatus');
let t, admin, U;
const at = (date, hh) => new Date(HN.bnd(date).getTime() - (21 - hh) * 3600e3); // Toshkent vaqti hh:00
async function score(user, date, s, sec = 100, hh = 15) {
  await DayScore.collection.insertOne({ user: user._id, date, day: Math.floor(Math.random() * 1e6), score: s, acc: s, sec, group_name: user.group_name, createdAt: at(date, hh), updatedAt: at(date, hh) });
}
before(async () => {
  t = await H.setup(); admin = await t.makeAdmin();
  for (const n of ['Lola Nazarova', 'Bobur Aliyev', 'Madina Karimova']) await t.makeStudent(n);
  await t.makeStudent('Jasur Toirov', 'pass1234', '2-guruh');
  await t.makeStudent('Kichik Ali', 'pass1234', '2-guruh');
  await H.User.updateOne({ full_name: 'Kichik Ali' }, { $set: { program: 'kids' } });
  U = Object.fromEntries((await H.User.find({ role: 'student' }).lean()).map((u) => [u.full_name.split(' ')[0], u]));
});
after(async () => { await t.teardown(); });

test('21:00 oynasi: Kun qahramoni, Guruh yulduzi, Kids alohida, ota-onaga xabar', async () => {
  const d = '2026-12-14';
  await score(U.Lola, d, 92, 300); await score(U.Bobur, d, 92, 200); await score(U.Jasur, d, 80);
  await score(U.Madina, d, 100, 50, 22); // 21:00 dan keyin — ertangi hisobga
  await score(U.Madina, D.addDays(d, -1), 100, 50, 20); // kecha 20:00 — oldingi hisob
  await KidsScore.collection.insertOne({ user: U.Kichik._id, n: 5, best: 90, createdAt: at(d, 10), updatedAt: at(d, 10) });
  const r = await HN.computeDaily(d);
  assert.equal(r.day_hero, 2);
  const hero = await Honor.findOne({ kind: 'day_hero', track: 'main', period: d }).lean();
  assert.equal(hero.user_name, 'Bobur Aliyev'); // teng ball — tezroq yechgan
  assert.equal((await Honor.findOne({ kind: 'day_hero', track: 'kids', period: d }).lean()).user_name, 'Kichik Ali');
  assert.equal((await Honor.findOne({ kind: 'group_star', track: 'main', period: d, group_name: '2-guruh' }).lean()).user_name, 'Jasur Toirov');
  assert.equal(+hero.until - +hero.from, 864e5);
  assert.ok(await Ev.exists({ type: 'honor', student: U.Bobur._id }));
  // takror chaqirish — ikkinchi unvon yo'q
  assert.equal((await HN.computeDaily(d)).day_hero, 0);
});

test("API: bugungi qahramonlar, ustoz tanlovi haftada bir, ota-ona o'chirsa ko'rinmaydi", async () => {
  const now = new Date();
  await Honor.create({ kind: 'day_hero', track: 'main', period: 'x1', user: U.Lola._id, user_name: 'Lola Nazarova', value: 95, from: new Date(now - 1000), until: new Date(+now + 864e5) });
  const st = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Jasur Toirov', password: 'pass1234' } })).data.token;
  const r = await t.call('GET', '/api/honors/today', { token: st });
  assert.equal(r.status, 200);
  assert.ok(r.data.honors.some((h) => h.name === 'Lola Nazarova' && h.label === 'Kun qahramoni' && h.value_text === '95 ball'));
  const tc = await t.call('POST', '/api/honors/teacher-choice', { token: admin, body: { student_id: String(U.Madina._id), note: 'Darsda juda faol' } });
  assert.equal(tc.status, 201);
  assert.equal((await t.call('POST', '/api/honors/teacher-choice', { token: admin, body: { student_id: String(U.Bobur._id), note: 'Faol' } })).status, 429);
  assert.equal((await t.call('POST', '/api/honors/teacher-choice', { token: st, body: { student_id: String(U.Bobur._id), note: 'Faol' } })).status, 403);
  const mine = await t.call('GET', '/api/honors/user/me', { token: st });
  assert.equal(mine.status, 200);
  assert.equal((await t.call('GET', `/api/honors/user/${U.Lola._id}`, { token: st })).status, 403);
  // ota-ona
  const p = await t.call('POST', '/api/auth/register', { body: { full_name: 'Lola Ota', password: 'pass1234', role: 'parent' } });
  await H.User.updateOne({ full_name: 'Lola Ota' }, { $set: { role: 'parent', children: [U.Lola._id] } });
  const pt = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Lola Ota', password: 'pass1234' } })).data.token;
  assert.ok(pt, JSON.stringify(p.data));
  assert.equal((await t.call('POST', `/api/honors/share/${U.Lola._id}`, { token: pt, body: { off: true } })).data.share_off, true);
  assert.ok(!(await t.call('GET', '/api/honors/today', { token: st })).data.honors.some((h) => h.name === 'Lola Nazarova'));
  assert.equal((await t.call('POST', `/api/honors/share/${U.Bobur._id}`, { token: pt, body: { off: true } })).status, 403);
  await H.User.updateOne({ _id: U.Lola._id }, { $set: { share_off: false } });
});

test("Qahramonlar zali: 3 kun ketma-ket g'olib — unvon keyingisiga", async () => {
  await Honor.deleteMany({});
  const base = '2026-11-02';
  for (let i = 0; i < 4; i++) { const d = D.addDays(base, i); await score(U.Madina, d, 99, 10); await score(U.Bobur, d, 70); await HN.computeDaily(d); }
  const heroes = (await Honor.find({ kind: 'day_hero', track: 'main' }).sort({ period: 1 }).lean()).map((h) => h.user_name.split(' ')[0]);
  assert.deepEqual(heroes, ['Madina', 'Madina', 'Madina', 'Bobur']);
  assert.ok(await Honor.exists({ kind: 'hall_of_fame', user: U.Madina._id }));
  assert.ok(await Honor.exists({ kind: 'streak', user: U.Madina._id, value: 4 }));
  const w = await HN.computeWeekly(D.addDays(base, 5));
  assert.equal(w.week_hero, 1);
});

test('Kids: yangi tugatilgan kun KidsScore ga yoziladi (takror emas)', async () => {
  const tk = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Kichik Ali', password: 'pass1234' } })).data.token;
  await KidsScore.deleteMany({ user: U.Kichik._id });
  const st = { prog: { 1: { done: true, best: 85 }, 2: { done: false, best: 40 } }, log: {}, ts: 1 };
  const r = await t.call('PUT', '/api/student/kids', { token: tk, body: { state: st } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await t.call('PUT', '/api/student/kids', { token: tk, body: { state: st } });
  assert.equal(await KidsScore.countDocuments({ user: U.Kichik._id }), 1);
  st.prog[1].best = 95; st.ts = 2;
  await t.call('PUT', '/api/student/kids', { token: tk, body: { state: st } });
  assert.equal(await KidsScore.countDocuments({ user: U.Kichik._id }), 2);
});
