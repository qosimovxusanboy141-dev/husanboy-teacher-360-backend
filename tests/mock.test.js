const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, s2, tch, tch2, par, M, W;
const good = (m) => Object.fromEntries(m.sec.filter((s) => s.k !== 'W' && s.k !== 'S').flatMap((s) => s.parts.flatMap((p) => p.qs)).map((q) => [q.id, q.t === 'ord' ? q.items.map((_, i) => i) : Array.isArray(q.a) ? q.a[0] : q.a]));
before(async () => {
  t = await H.setup(); admin = await t.makeAdmin(); M = require('../lib/mockCheck'); W = M.data(3);
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Mock Bir', '1-guruh'); s2 = await reg('Mock Ikki', '2-guruh');
  const ust = async (n, p, g) => { await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: n, password: 'pass12345', phone: p, groups: [g] } }); return (await t.call('POST', '/api/auth/login', { body: { phone: p.replace(/\D/g, ''), password: 'pass12345' } })).data.token; };
  tch = await ust('Mock Ustoz', '90 111 22 33', '1-guruh'); tch2 = await ust('Boshqa Ustoz', '90 111 22 44', '2-guruh');
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 111 22 55', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });

test('hamma tayyor mock fayllar to\'liq: kalitlar 100% beradi, bo\'sh javob 0%', () => {
  let n = 0; for (let w = 1; w <= 60; w++) { const m = M.data(w); if (!m) continue; n++; assert.equal(m.week, w); assert.equal(m.level, M.levelOf(w)); assert.deepEqual(M.score(m, good(m)).s, { L: 100, R: 100, G: 100 }, `hafta ${w}`); assert.deepEqual(M.score(m, {}).s, { L: 0, R: 0, G: 0 }); assert.ok(M.speakKeys(m).length >= 3); }
  assert.ok(n >= 1);
});
test('ustoz belgilaydi, o\'quvchi topshiradi, server tekshiradi, ustoz baholaydi', async () => {
  const at = new Date(Date.now() - 60000).toISOString();
  assert.equal((await t.call('POST', '/api/mocks/submit', { token: s1.token, body: { week: 3, answers: {} } })).status, 409); // belgilanmagan
  assert.equal((await t.call('POST', '/api/mocks/sessions', { token: tch, body: { group: '2-guruh', week: 3, at } })).status, 403);
  assert.equal((await t.call('POST', '/api/mocks/sessions', { token: s1.token, body: { group: '1-guruh', week: 3, at } })).status, 403);
  assert.equal((await t.call('POST', '/api/mocks/sessions', { token: tch, body: { group: '1-guruh', week: 99, at } })).status, 400);
  assert.equal((await t.call('POST', '/api/mocks/sessions', { token: tch, body: { group: '1-guruh', week: 3, at } })).status, 201);
  const v = (await t.call('GET', '/api/mocks', { token: s1.token })).data; assert.equal(v.assign.week, 3); assert.equal(v.assign.open, true);
  assert.equal((await t.call('GET', '/api/mocks', { token: s2.token })).data.assign, null);
  const a = good(W); a.L1 = 0; a.G10 = 'on'; a.soxta = 'x'.repeat(5000);
  const r = (await t.call('POST', '/api/mocks/submit', { token: s1.token, body: { week: 3, answers: a, writing: 'My room is small.', s: { L: 100 } } })).data.result;
  assert.equal(r.s.L, 93); assert.equal(r.s.R, 100); assert.equal(r.s.G, 95); assert.equal(r.ok, false);
  const again = (await t.call('POST', '/api/mocks/submit', { token: s1.token, body: { week: 3, answers: good(W) } })).data.result; assert.equal(again.s.L, 93); assert.equal(again.id, r.id); // bir marta
  // begona ustoz va o'quvchi ko'ra olmaydi
  for (const x of [tch2, s2.token, par]) assert.equal((await t.call('GET', `/api/mocks/results/${r.id}`, { token: x })).status, 404);
  assert.equal((await t.call('POST', `/api/mocks/results/${r.id}/grade`, { token: tch2, body: { W: [5, 5, 5, 5], S: [5, 5, 5, 5] } })).status, 404);
  assert.equal((await t.call('POST', `/api/mocks/results/${r.id}/grade`, { token: s1.token, body: { W: [5, 5, 5, 5], S: [5, 5, 5, 5] } })).status, 403);
  const one = (await t.call('GET', `/api/mocks/results/${r.id}`, { token: tch })).data.result; assert.equal(one.w, 'My room is small.'); assert.equal(one.a.soxta, undefined);
  assert.equal((await t.call('POST', `/api/mocks/results/${r.id}/grade`, { token: tch, body: { W: [4, 4, 4], S: [9, 5, 5, 5] } })).status, 400);
  const g = (await t.call('POST', `/api/mocks/results/${r.id}/grade`, { token: tch, body: { W: [4, 4, 4, 4], S: [3, 3, 4, 4] } })).data.result;
  assert.equal(g.s.W, 80); assert.equal(g.s.S, 70); assert.equal(g.avg, Math.round((93 + 100 + 95 + 80 + 70) / 5)); assert.equal(g.ok, true);
  const ev = (await t.call('GET', '/api/events', { token: par })).data.events.find((x) => x.type === 'mock_done'); assert.match(ev.title, /3-hafta mock — 88%/);
  const p = (await t.call('GET', `/api/mocks?child=${s1.user.id}`, { token: par })).data; assert.equal(p.results.length, 1);
  assert.equal((await t.call('GET', `/api/mocks?child=${s2.user.id}`, { token: par })).status, 403);
  const c = (await t.call('GET', '/api/mocks', { token: admin })).data; assert.equal(c.role, 'ceo'); assert.equal(c.summary.find((x) => x.g === '1-guruh').avg, 88); assert.equal(c.trend[0].avg, 88);
  assert.equal((await t.call('GET', '/api/mocks', { token: tch })).data.results.length, 1); assert.equal((await t.call('GET', '/api/mocks', { token: tch2 })).data.results.length, 0);
  const { candidates } = require('../lib/feed'); if (candidates) { const f = await candidates(await require('../models/User').findById(s1.user.id).lean()); assert.ok(f.some((x) => x.key === 'mw:3' && x.stats.length === 5)); }
  const sid = (await t.call('GET', '/api/mocks', { token: tch })).data.sessions[0].id; assert.equal((await t.call('DELETE', `/api/mocks/sessions/${sid}`, { token: tch })).status, 409);
});
test('ovoz: ota-ona ruxsatisiz saqlanmaydi, begona eshitolmaydi, ruxsat olinsa o\'chadi', async () => {
  await t.call('POST', '/api/mocks/sessions', { token: tch2, body: { group: '2-guruh', week: 3, at: new Date(Date.now() - 1000).toISOString() } });
  const b64 = Buffer.alloc(3000, 7).toString('base64'), body = { week: 3, k: 'S1', mime: 'audio/webm;codecs=opus', b64 };
  assert.equal((await t.call('POST', '/api/mocks/audio', { token: s2.token, body })).status, 403);
  assert.equal((await t.call('POST', `/api/mocks/mic/${s2.user.id}`, { token: par, body: { ok: true } })).status, 403); // begona ota-ona
  assert.equal((await t.call('POST', `/api/mocks/mic/${s2.user.id}`, { token: s2.token, body: { ok: true } })).status, 403);
  assert.equal((await t.call('POST', `/api/mocks/mic/${s2.user.id}`, { token: tch2, body: { ok: true } })).data.mic, true);
  assert.equal((await t.call('POST', '/api/mocks/audio', { token: s2.token, body: { ...body, k: 'HACK' } })).status, 400);
  assert.equal((await t.call('POST', '/api/mocks/audio', { token: s2.token, body: { ...body, mime: 'text/html' } })).status, 400);
  assert.equal((await t.call('POST', '/api/mocks/audio', { token: s2.token, body })).status, 200);
  assert.equal((await t.call('GET', `/api/mocks/audio/${s2.user.id}/3/S1`, { token: tch2 })).data.b64, b64);
  for (const x of [tch, s1.token, par]) assert.equal((await t.call('GET', `/api/mocks/audio/${s2.user.id}/3/S1`, { token: x })).status, 404);
  const { MockAudio } = require('../models/Mock'); const ix = MockAudio.schema.indexes().find(([k]) => k.createdAt); assert.equal(ix[1].expireAfterSeconds, 7 * 86400);
  await t.call('POST', `/api/mocks/mic/${s2.user.id}`, { token: tch2, body: { ok: false } }); assert.equal(await MockAudio.countDocuments({ user: s2.user.id }), 0);
});
test('ustoz belgilamasa: eslatma, 2 kundan keyin o\'zi ochiladi', async () => {
  const { mockTick } = require('../controllers/mockController'), { MockSession, MockResult } = require('../models/Mock'), CS = require('../models/CourseState'), Ev = require('../models/Event');
  await MockSession.deleteMany({}); await MockResult.deleteMany({});
  await CS.updateOne({ user: s1.user.id }, { $set: { state: { u: 18 } } }, { upsert: true });
  assert.equal(await mockTick(), 1); assert.equal(await mockTick(), 0); assert.equal(await MockSession.countDocuments(), 0);
  assert.equal(await mockTick(new Date(Date.now() + 2 * 864e5 + 1000)), 1); const s = await MockSession.findOne().lean(); assert.equal(s.week, 3); assert.equal(s.auto, true);
  assert.equal(await mockTick(new Date(Date.now() + 3 * 864e5)), 0); assert.ok(await Ev.exists({ key: 'mock_rem:1-guruh:3' }));
});
