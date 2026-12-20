const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, s2, tch, par;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Imtihon Bir', '1-guruh'); s2 = await reg('Imtihon Ikki', '1-guruh');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Imtihon Ustoz', password: 'pass12345', phone: '90 787 87 87', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '907878787', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 787 87 87', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });

test("nazorat imtihoni: server savol tanlaydi, javobsiz beradi, server tekshiradi, bir urinish, 80% o'tish", async () => {
  assert.equal((await t.call('POST', '/api/exams', { token: tch, body: { group: '2-guruh', level: 'A1', unit_from: 1, unit_to: 4 } })).status, 403);
  const c = await t.call('POST', '/api/exams', { token: tch, body: { group: '1-guruh', level: 'A1', unit_from: 1, unit_to: 4, n: 10, minutes: 20 } });
  assert.equal(c.status, 201); assert.equal(c.data.n, 10);
  const id = (await t.call('GET', '/api/exams', { token: s1.token })).data.exams[0].id;
  const st = (await t.call('POST', `/api/exams/${id}/start`, { token: s1.token })).data;
  assert.equal(st.items.length, 10); assert.ok(st.items.every((x) => !('a' in x)));
  // to'g'ri javoblar serverdan (test uchun bazadan) olinadi
  const Exam = require('../models/Exam'); const e = await Exam.findById(id).lean();
  const C = require('../lib/answerCheck');
  const ans = e.items.map((it, i) => (i < 8 ? C.variants(it.a)[0] || C.strip(it.a) : 'xato javob'));
  const r = (await t.call('POST', `/api/exams/${id}/submit`, { token: s1.token, body: { answers: ans } })).data;
  assert.equal(r.correct, 8); assert.equal(r.pct, 80); assert.equal(r.passed, true); assert.equal(r.review.length, 10);
  assert.equal((await t.call('POST', `/api/exams/${id}/submit`, { token: s1.token, body: { answers: ans } })).status, 409);
  assert.equal((await t.call('POST', `/api/exams/${id}/start`, { token: s1.token })).status, 409);
  const ev = (await t.call('GET', '/api/events', { token: par })).data.events.find((x) => x.type === 'exam_pass');
  assert.match(ev.title, /80% \(o'tdi\)/);
  const tl = (await t.call('GET', '/api/exams', { token: tch })).data.exams[0];
  assert.equal(tl.done, 1); assert.equal(tl.passed, 1); assert.deepEqual(tl.missing, ['Imtihon Ikki']);
  assert.equal((await t.call('DELETE', `/api/exams/${id}`, { token: tch })).status, 409);
});
