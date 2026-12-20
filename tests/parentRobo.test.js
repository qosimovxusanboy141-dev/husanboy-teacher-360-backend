const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, s2, p, tch, pid;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Lola Robo', '1-guruh'); s2 = await reg('Boshqa Bola', '2-guruh');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Robo Ustoz', password: 'pass12345', phone: '90 111 22 33', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '901112233', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  const pr = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 222 33 44', code, password: 'ota123456', full_name: 'Robo Ota' } })).data;
  p = pr.token; pid = pr.user.id;
});
after(async () => { await t.teardown(); });

test("insights: faqat o'z farzandi, haqiqiy ma'lumotdan javob", async () => {
  await t.call('POST', '/api/student/day-score', { token: s1.token, body: { day: 4, score: 91 } });
  await t.call('PUT', '/api/student/course', { token: s1.token, body: { state: { cv: 360, u: 3, d: {}, bank: {
    a: { q: { t: 'mcq', q: 'apple?', o: ['olma', 'nok'], a: 0, src: "Lug'at · Food" }, n: 0, at: 1 },
    b: { q: { t: 'gap', q: 'I ___ a boy', a: ['am'], src: 'Grammatika · to be' }, n: 0, at: 2 },
  } } } });
  const r = await t.call('GET', `/api/parent/insights/${s1.user.id}`, { token: p });
  assert.equal(r.status, 200);
  assert.equal(r.data.child.full_name, 'Lola Robo');
  assert.equal(r.data.level.name, 'A1');
  assert.equal(r.data.today[0].score, 91);
  assert.equal(r.data.weak.total, 2);
  assert.deepEqual(r.data.weak.words.sort(), ['am', 'olma']);
  assert.equal((await t.call('GET', `/api/parent/insights/${s2.user.id}`, { token: p })).status, 404);
  assert.equal((await t.call('GET', `/api/parent/insights/${s1.user.id}`, { token: s1.token })).status, 403);
});

test("ota-ona ustozga savol yuboradi, ustoz ko'radi va javob beradi", async () => {
  assert.equal((await t.call('POST', '/api/parent/ask-teacher', { token: p, body: { child_id: s2.user.id, body: 'salom' } })).status, 404);
  assert.equal((await t.call('POST', '/api/parent/ask-teacher', { token: p, body: { child_id: s1.user.id, body: '  ' } })).status, 400);
  const a = await t.call('POST', '/api/parent/ask-teacher', { token: p, body: { child_id: s1.user.id, body: 'Uyda qanday yordam beray?' } });
  assert.equal(a.status, 201); assert.equal(a.data.sent, 1);
  const th = await t.call('GET', '/api/staff/parent-messages', { token: tch });
  assert.equal(th.status, 200);
  assert.equal(th.data.threads.length, 1);
  assert.equal(th.data.threads[0].parent_name, 'Robo Ota');
  assert.deepEqual(th.data.threads[0].children, ['Lola Robo']);
  assert.equal(th.data.threads[0].messages[0].body, 'Uyda qanday yordam beray?');
  assert.equal(th.data.threads[0].waiting, true);
  const pid = th.data.threads[0].parent_id;
  assert.equal((await t.call('POST', '/api/staff/parent-messages', { token: tch, body: { to: pid, body: "Har kuni 8 ta so'zni so'rang." } })).status, 201);
  // ota-ona javobni ko'radi
  const pm = await t.call('GET', '/api/parent/messages', { token: p });
  assert.deepEqual(pm.data.messages.map((m) => [m.mine, m.body]), [[true, 'Uyda qanday yordam beray?'], [false, "Har kuni 8 ta so'zni so'rang."]]);
  // yozmagan ota-onaga / o'quvchiga javob berib bo'lmaydi
  assert.equal((await t.call('POST', '/api/staff/parent-messages', { token: tch, body: { to: s1.user.id, body: 'x' } })).status, 404);
  assert.equal((await t.call('GET', '/api/staff/parent-messages', { token: p })).status, 403);
  assert.equal((await t.call('GET', '/api/staff/parent-messages', { token: s1.token })).status, 403);
  // o'quvchi ota-onaga oddiy xabar orqali yoza olmaydi (ustoz nomi bilan ko'rinib qolmasin)
  assert.equal((await t.call('POST', '/api/class/messages', { token: s1.token, body: { to: pid, body: 'salom' } })).status, 403);
  assert.ok((await t.call('GET', '/api/parent/messages', { token: p })).data.messages.every((m) => m.mine || m.other_name === 'Robo Ustoz'));
});
