const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const BookScore = require('../models/BookScore');
const C = require('../controllers/bookGradeController');
let t, admin, tch, tch2, par, s1, s2, x1;
const P = { group: '1-guruh', level: 'A1', unit: 1, day: 4 };
const Q = (o = {}) => `/api/journal/book?${new URLSearchParams({ ...P, ...o })}`;
const it = (ex, correct, total = 5) => ({ ex, title: `Mashq ${ex}`, total, correct });
const save = (rows, o = {}, tok = tch) => t.call('POST', '/api/journal/book', { token: tok, body: { ...P, notify: false, rows, ...o } });
const row = (s, ...items) => ({ student_id: s.user.id, items });
const events = async () => (await t.call('GET', '/api/events', { token: par })).data.events.filter((e) => e.type === 'book_score');
before(async () => {
  t = await H.setup(); await BookScore.init();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Kitob Bir', '1-guruh'); s2 = await reg('Kitob Ikki', '1-guruh'); x1 = await reg('Begona Bola', '2-guruh');
  const T = async (phone, groups) => { await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: `Ustoz ${phone}`, password: 'pass12345', phone, groups } }); return (await t.call('POST', '/api/auth/login', { body: { phone, password: 'pass12345' } })).data.token; };
  tch = await T('904445501', ['1-guruh']); tch2 = await T('904445502', ['2-guruh']);
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 777 88 01', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });

test("keyingi mashq saqlanganda oldingi ball o'chmaydi", async () => {
  assert.equal((await save([row(s1, it('r', 7, 8))])).data.saved, 1);
  await save([row(s1, it('g', 3, 4))]);
  const d = (await t.call('GET', Q(), { token: tch })).data;
  assert.deepEqual(d.scores[s1.user.id].items, { r: 7, g: 3 });
  const doc = await BookScore.findOne({ user: s1.user.id, src: 'class' }).lean();
  assert.equal(doc.correct, 10); assert.equal(doc.total, 12); assert.equal(doc.pct, 83); assert.ok(doc.createdAt && doc.updatedAt);
  // o'sha mashq qayta kiritilsa yangilanadi (takrorlanmaydi)
  await save([row(s1, it('g', 4, 4))]);
  const e = await BookScore.findOne({ user: s1.user.id }).lean();
  assert.equal(e.items.length, 2); assert.equal(e.correct, 11);
});

test("bir vaqtda kelgan ballar yo'qolmaydi", async () => {
  const R = await Promise.all(Array.from({ length: 12 }, (_, i) => save([row(s2, it(`h${i}`, i % 6))], { day: 5 })));
  assert.ok(R.every((r) => r.status === 200));
  const docs = await BookScore.find({ user: s2.user.id, day: 5 }).lean();
  assert.equal(docs.length, 1); assert.equal(docs[0].items.length, 12);
  assert.equal(docs[0].correct, docs[0].items.reduce((a, x) => a + x.correct, 0));
});

test("ball o'chirish: correct null — faqat shu mashq, hammasi o'chsa yozuv qolmaydi", async () => {
  await save([row(s2, it('a', 1), it('b', 2))], { day: 6 });
  await save([row(s2, { ex: 'a', correct: null })], { day: 6 });
  assert.deepEqual((await t.call('GET', Q({ day: 6 }), { token: tch })).data.scores[s2.user.id].items, { b: 2 });
  await save([row(s2, { ex: 'b', correct: null })], { day: 6 });
  assert.equal(await BookScore.countDocuments({ user: s2.user.id, day: 6 }), 0);
  assert.equal((await save([row(s2, { ex: 'zz', correct: null })], { day: 6 })).status, 200);
  assert.equal(await BookScore.countDocuments({ user: s2.user.id, day: 6 }), 0);
});

test("ota-onaga: saqlashda xabar yo'q, yakunda bitta, ikki marta bosilsa takrorlanmaydi", async () => {
  assert.equal((await events()).length, 0);
  const fin = () => t.call('POST', '/api/journal/book/finish', { token: tch, body: P });
  const R = await Promise.all([fin(), fin(), fin()]);
  assert.equal(R.reduce((a, r) => a + r.data.sent, 0), 1);
  let ev = await events();
  assert.equal(ev.length, 1); assert.match(ev[0].title, /11\/12 \(92%\)/);
  assert.equal((await t.call('GET', Q(), { token: tch })).data.scores[s1.user.id].sent, true);
  // keyin ball o'zgarsa — yana bitta xabar (o'sha voqea yangilanadi)
  await save([row(s1, it('h1', 0))]);
  assert.equal((await t.call('GET', Q(), { token: tch })).data.scores[s1.user.id].sent, false);
  assert.equal((await fin()).data.sent, 1);
  ev = await events(); assert.equal(ev.length, 1); assert.match(ev[0].title, /11\/17 \(65%\)/); assert.match(ev[0].body, /Qiyinchilik: Mashq h1/);
});

test("ustoz yuborishni unutsa — 1 soatdan keyin o'zi ketadi", async () => {
  await save([row(s1, it('q', 5))], { day: 7 });
  assert.equal(await C.sendStale(), 0);
  assert.equal(await C.sendStale(Date.now() + 61 * 60 * 1000), 2); // s1 7-kun va s2 5-kun
  assert.equal(await C.sendStale(Date.now() + 62 * 60 * 1000), 0);
  assert.ok((await events()).some((e) => /7-kun/.test(e.body)));
});

test("eski ilova (notify yo'q): darhol hisobot ketadi", async () => {
  await save([row(s1, it('w', 2))], { day: 8, notify: undefined });
  assert.ok((await events()).some((e) => /8-kun/.test(e.body)));
});

test("ruxsat va noto'g'ri ma'lumot", async () => {
  assert.equal((await t.call('GET', Q(), { token: tch2 })).status, 403);
  assert.equal((await save([row(s1, it('r', 1))], {}, tch2)).status, 403);
  assert.equal((await t.call('POST', '/api/journal/book/finish', { token: tch2, body: P })).status, 403);
  assert.equal((await t.call('GET', Q(), { token: par })).status, 403);
  assert.equal((await t.call('GET', Q({ level: 'C9' }), { token: tch })).status, 400);
  assert.equal((await t.call('GET', Q({ unit: 'x' }), { token: tch })).status, 400);
  // boshqa guruh bolasi e'tiborga olinmaydi; to'g'ri javob sondan oshmaydi; "$" belgisi buzmaydi
  assert.equal((await save([row(x1, it('r', 1))])).data.saved, 0);
  await save([row(s2, { ex: 'm', title: '$price {{x}}', total: 4, correct: 99 }, { ex: 'n', title: 'x', total: 0, correct: 1 }, null, { ex: '' })], { day: 9 });
  const d = await BookScore.findOne({ user: s2.user.id, day: 9 }).lean();
  assert.equal(d.items.length, 1); assert.equal(d.items[0].title, '$price {{x}}'); assert.equal(d.pct, 100);
  // bugun kelmagan o'quvchi "away" ro'yxatida
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  await t.call('PUT', '/api/journal/mark', { token: tch, body: { student_id: s2.user.id, date: today, status: 'absent' } });
  assert.deepEqual((await t.call('GET', Q(), { token: tch })).data.away, [s2.user.id]);
});
