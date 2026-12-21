const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const LiveRoom = require('../models/LiveRoom');
const Attendance = require('../models/Attendance');
const cf = require('../lib/cfRealtime');
let t, admin, teacher, st1, st2, par, U;
const login = async (body) => (await t.call('POST', '/api/auth/login', { body })).data.token;
before(async () => {
  t = await H.setup(); admin = await t.makeAdmin();
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Onlayn Ustoz', password: 'pass12345', phone: '90 717 17 19', groups: ['1-guruh'] } });
  teacher = await login({ login: '907171719', password: 'pass12345' });
  await t.makeStudent('Lola Nazarova'); await t.makeStudent('Jasur Toirov', 'pass1234', '2-guruh'); await t.makeStudent('Kichik Ali');
  await H.User.updateOne({ full_name: 'Kichik Ali' }, { $set: { program: 'kids' } });
  U = Object.fromEntries((await H.User.find({ role: 'student' }).lean()).map((u) => [u.full_name.split(' ')[0], u]));
  st1 = await login({ full_name: 'Lola Nazarova', password: 'pass1234' }); st2 = await login({ full_name: 'Jasur Toirov', password: 'pass1234' });
  await t.call('POST', '/api/auth/register', { body: { full_name: 'Ali Ota', password: 'pass1234' } });
  await H.User.updateOne({ full_name: 'Ali Ota' }, { $set: { role: 'parent', children: [U.Kichik._id] } });
  par = await login({ full_name: 'Ali Ota', password: 'pass1234' });
});
after(async () => { await t.teardown(); });

test("jonli dars: ruxsatlar, kirish, qo'l ko'tarish, so'z berish, davomat", async () => {
  assert.equal((await t.call('POST', '/api/live', { token: teacher, body: { kind: 'lesson', group: '2-guruh' } })).status, 403);
  const c = await t.call('POST', '/api/live', { token: teacher, body: { kind: 'lesson', group: '1-guruh', title: 'Present Simple' } });
  assert.equal(c.status, 201); assert.equal(c.data.room.status, 'live');
  const id = c.data.room.id;
  assert.equal((await t.call('GET', '/api/live', { token: st1 })).data.rooms.length, 1);
  assert.equal((await t.call('GET', '/api/live', { token: st2 })).data.rooms.length, 0);
  assert.equal((await t.call('POST', `/api/live/${id}/join`, { token: st2 })).status, 403);
  const tj = await t.call('POST', `/api/live/${id}/join`, { token: teacher });
  assert.equal(tj.data.me.send_max, '1080'); assert.equal(tj.data.media.ready, false);
  const j = await t.call('POST', `/api/live/${id}/join`, { token: st1 });
  assert.equal(j.status, 200); assert.equal(j.data.me.can_speak, false); assert.equal(j.data.me.send_max, '480'); assert.equal(j.data.me.can_cam, true);
  // kids: ota-ona ruxsatisiz kamera yo'q
  const kid = await login({ full_name: 'Kichik Ali', password: 'pass1234' });
  assert.equal((await t.call('POST', `/api/live/${id}/join`, { token: kid })).data.me.can_cam, false);
  assert.equal((await t.call('POST', `/api/live/cam-ok/${U.Kichik._id}`, { token: par, body: { ok: true } })).data.cam_ok, true);
  assert.equal((await t.call('POST', `/api/live/${id}/join`, { token: kid })).data.me.can_cam, true);
  let s = await t.call('POST', `/api/live/${id}/ping`, { token: st1, body: { cam: true, mic: true } });
  assert.equal(s.data.people.find((p) => p.name === 'Lola Nazarova').mic, false); // so'z berilmagan
  await t.call('POST', `/api/live/${id}/hand`, { token: st1, body: { up: true } });
  s = await t.call('GET', `/api/live/${id}/state`, { token: teacher });
  assert.equal(s.data.people.find((p) => p.name === 'Lola Nazarova').hand, true);
  assert.equal((await t.call('POST', `/api/live/${id}/moderate`, { token: st1, body: { action: 'mute_all' } })).status, 403);
  await t.call('POST', `/api/live/${id}/moderate`, { token: teacher, body: { action: 'speak', user: String(U.Lola._id), allow: true } });
  s = await t.call('POST', `/api/live/${id}/ping`, { token: st1, body: { cam: true, mic: true } });
  const me = s.data.people.find((p) => p.name === 'Lola Nazarova'); assert.equal(me.mic, true); assert.equal(me.hand, false);
  // media: Cloudflare sozlanmagan — 503
  assert.equal((await t.call('POST', `/api/live/${id}/media/session`, { token: st1 })).status, 503);
  // davomat: 2 daqiqa qatnashgan
  await LiveRoom.updateOne({ _id: id, 'participants.user': U.Lola._id }, { $set: { 'participants.$.total_sec': 120 } });
  assert.equal((await t.call('POST', `/api/live/${id}/end`, { token: st1 })).status, 403);
  assert.equal((await t.call('POST', `/api/live/${id}/end`, { token: teacher })).status, 200);
  const a = await Attendance.findOne({ user: U.Lola._id }).lean();
  assert.equal(a.status, 'present'); assert.match(a.note, /Onlayn dars/);
});

test('majlis va shaxsiy suhbat: faqat tegishli ota-ona; administrator dars ocha olmaydi', async () => {
  const m = await t.call('POST', '/api/live', { token: admin, body: { kind: 'meeting', group: '1-guruh', starts_at: new Date(Date.now() + 3600e3).toISOString() } });
  assert.equal(m.status, 201); assert.equal(m.data.room.status, 'scheduled');
  assert.equal((await t.call('GET', '/api/live', { token: par })).data.rooms.filter((r) => r.kind === 'meeting').length, 1); // farzandi 1-guruhda
  assert.equal((await t.call('POST', `/api/live/${m.data.room.id}/join`, { token: par })).status, 400); // hali boshlanmagan
  const pid = String((await H.User.findOne({ full_name: 'Ali Ota' }))._id);
  const p = await t.call('POST', '/api/live', { token: teacher, body: { kind: 'private', parent_id: pid } });
  assert.equal(p.status, 201);
  assert.equal((await t.call('POST', `/api/live/${p.data.room.id}/join`, { token: par })).data.me.can_speak, true);
  assert.equal((await t.call('POST', `/api/live/${p.data.room.id}/join`, { token: st1 })).status, 403);
  const LiveController = require('../controllers/liveController');
  await LiveRoom.updateOne({ _id: m.data.room.id }, { $set: { starts_at: new Date(Date.now() + 10 * 60e3) } });
  assert.equal((await LiveController.liveTick()).reminded, 1);
});

test('media proksi: Cloudflare chaqiruvi kalit bilan, begona trek rad etiladi; trafik chegarasi sifatni pasaytiradi', async () => {
  process.env.CF_REALTIME_APP_ID = 'app1'; process.env.CF_REALTIME_APP_SECRET = 'sekret';
  const calls = [];
  cf.setFetch(async (url, o) => { calls.push({ url, o }); return { ok: true, json: async () => (url.endsWith('/sessions/new') ? { sessionId: 'S' + calls.length } : { sessionDescription: { type: 'answer', sdp: 'x' } }) }; });
  const c = await t.call('POST', '/api/live', { token: teacher, body: { kind: 'lesson', group: '1-guruh' } });
  const id = c.data.room.id;
  await t.call('POST', `/api/live/${id}/join`, { token: teacher }); await t.call('POST', `/api/live/${id}/join`, { token: st1 });
  const s1 = (await t.call('POST', `/api/live/${id}/media/session`, { token: teacher })).data.sessionId;
  assert.ok(s1); assert.equal(calls[0].o.headers.Authorization, 'Bearer sekret'); assert.match(calls[0].url, /apps\/app1\/sessions\/new$/);
  const pub = await t.call('POST', `/api/live/${id}/media/tracks`, { token: teacher, body: { sessionDescription: { type: 'offer', sdp: 'o' }, tracks: [{ location: 'local', mid: '0', trackName: 'video', kind: 'video' }] } });
  assert.equal(pub.status, 200);
  await t.call('POST', `/api/live/${id}/media/session`, { token: st1 });
  assert.equal((await t.call('POST', `/api/live/${id}/media/tracks`, { token: st1, body: { tracks: [{ location: 'remote', sessionId: 'BEGONA', trackName: 'video' }] } })).status, 403);
  assert.equal((await t.call('POST', `/api/live/${id}/media/tracks`, { token: st1, body: { tracks: [{ location: 'remote', sessionId: s1, trackName: 'video' }] } })).status, 200);
  assert.equal((await t.call('POST', `/api/live/${id}/media/tracks`, { token: st1, body: { sessionDescription: { type: 'offer', sdp: 'o' }, tracks: [{ location: 'local', mid: '0', trackName: 'audio', kind: 'audio' }] } })).status, 403); // so'z yo'q
  const st = await t.call('GET', `/api/live/${id}/state`, { token: st1 });
  assert.deepEqual(st.data.people.find((p) => p.host).tracks, [{ name: 'video', kind: 'video' }]);
  // trafik 85% — sifat 480 ga tushadi
  await t.call('PUT', '/api/live/meter', { token: admin, body: { cap_gb: 10, warn_pct: 80 } });
  await t.call('POST', `/api/live/${id}/usage`, { token: st1, body: { bytes: 4e9 } });
  await t.call('POST', `/api/live/${id}/usage`, { token: st1, body: { bytes: 4.5e9 } });
  assert.equal((await t.call('GET', '/api/live/meter', { token: admin })).data.level, 'warn');
  assert.equal((await t.call('POST', `/api/live/${id}/join`, { token: teacher })).data.me.send_max, '480');
  delete process.env.CF_REALTIME_APP_ID; delete process.env.CF_REALTIME_APP_SECRET;
});
