const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, User } = require('./helpers');

let t, admin, a;
before(async () => { t = await setup(); admin = await t.makeAdmin(); a = await t.makeStudent('Ali Valiyev'); });
after(async () => { await t.teardown(); });

test('kurs: sinxronlash birlashtiradi va jadvalga ball/kun tushadi', async () => {
  const s1 = { cv: 360, u: 1, d: { 0: { c: 1, t: 90 } }, pts: { d0: { date: '2026-10-20', p: 12 } } };
  const r1 = await t.call('PUT', '/api/student/course', { token: a.token, body: { state: s1 } });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.summary.points, 12);
  const s2 = { cv: 360, u: 2, d: { 1: { c: 1, t: 70 } }, pts: { d1: { date: '2026-10-21', p: 8 } } };
  const r2 = await t.call('PUT', '/api/student/course', { token: a.token, body: { state: s2 } });
  assert.equal(r2.data.summary.days_done, 2);
  assert.equal(r2.data.summary.points, 20);
  const g = await t.call('GET', '/api/student/course', { token: a.token });
  assert.equal(g.data.state.d[0].c, 1);
  const tb = await t.call('GET', '/api/class/table', { token: admin });
  const row = tb.data.students.find((x) => x.full_name === 'Ali Valiyev');
  assert.equal(row.course_days_done, 2);
  assert.equal(row.ball, 20);
  assert.equal((await t.call('PUT', '/api/student/course', { body: { state: s1 } })).status, 401);
  assert.equal((await t.call('PUT', '/api/student/course', { token: a.token, body: { state: 5 } })).status, 400);
  // eski (450 kunlik) ilova holati qabul qilinmaydi va serverdagini buzmaydi
  const old = await t.call('PUT', '/api/student/course', { token: a.token, body: { state: { u: 300, d: {} } } });
  assert.equal(old.status, 409);
  assert.equal(old.data.update_required, true);
  assert.equal((await t.call('GET', '/api/student/course', { token: a.token })).data.state.u, 2);
});

test('bloklangan o\'quvchi kursni sinxronlay olmaydi', async () => {
  await User.updateOne({ full_name: 'Ali Valiyev' }, { $set: { status: 'blocked' } });
  const r = await t.call('PUT', '/api/student/course', { token: a.token, body: { state: { cv: 360, u: 0 } } });
  assert.equal(r.status, 403);
  await User.updateOne({ full_name: 'Ali Valiyev' }, { $set: { status: 'active' } });
});

test('davomat: kechikdi/sababli va oflayn paket (bulk) takror yuborilsa ham xavfsiz', async () => {
  const id = (await User.findOne({ full_name: 'Ali Valiyev' }))._id.toString();
  const marks = [{ student_id: id, date: '2026-10-20', status: 'present' }, { student_id: id, date: '2026-10-22', status: 'late' }, { student_id: id, date: '2026-10-23', status: 'excused' }, { student_id: 'bad', date: '2026-10-23', status: 'present' }];
  const r = await t.call('POST', '/api/class/attendance/bulk', { token: admin, body: { marks } });
  assert.equal(r.status, 200);
  assert.equal(r.data.saved, 3);
  assert.equal(r.data.skipped, 1);
  await t.call('POST', '/api/class/attendance/bulk', { token: admin, body: { marks } });
  const att = await t.call('GET', '/api/class/attendance', { token: admin });
  assert.equal(att.data.attendance.filter((x) => x.student_id === id).length, 3);
  assert.equal((await t.call('POST', '/api/class/attendance/bulk', { token: a.token, body: { marks } })).status, 403);
});

test("kurs sahifasi yozgan holat ('20261224' sanasi): bugun bajardi, ota-onaga hisobot, ketma-ket kunlar va oxirgi dars to'g'ri", async () => {
  const D = require('../lib/dayStatus'), R = require('../lib/reports'), Event = require('../models/Event');
  const a = await t.makeStudent('Haqiqiy Kurs'), b = await t.makeStudent('Qilmagan Bola'), today = D.tashkentNow().date, raw = (n) => D.addDays(today, n).replace(/-/g, '');
  const parent = async (id, phone) => { const code = (await t.call('POST', `/api/staff/students/${id}/parent-code`, { token: admin })).data.code; return (await t.call('POST', '/api/auth/parent-register', { body: { phone, code, password: 'ota123456' } })).data.token; };
  const pa = await parent(a.user.id, '937778701'); await parent(b.user.id, '937778702');
  const state = { cv: 360, sv: 1, u: 2, st: { n: 2, best: 2, last: raw(0) }, d: { 0: { c: 1, t: 92, s: { 0: 1 }, at: raw(-1) }, 1: { c: 1, t: 88, s: { 0: 1 }, at: raw(0) }, 2: { c: 0, t: null, s: {} } }, pts: { d0: { date: raw(-1), c: 9, r: 1, b: 0, p: 15 }, d1: { date: raw(0), c: 8, r: 1, b: 0, p: 14 } }, ls: {} };
  const p = await t.call('PUT', '/api/student/course', { token: a.token, body: { state } }); assert.equal(p.status, 200); assert.equal(p.data.summary.last_study_date, today); assert.equal(Object.values(p.data.summary.week_points).reduce((x, y) => x + y, 0), 29);
  const st = (await t.call('GET', '/api/admin/status', { token: admin })).data, all = st.groups.flatMap((g) => g.students); assert.equal(all.find((x) => x.full_name === 'Haqiqiy Kurs').status, 'done'); assert.notEqual(all.find((x) => x.full_name === 'Qilmagan Bola').status, 'done');
  const kid = (await t.call('GET', '/api/parent/children', { token: pa })).data.children[0]; assert.equal(kid.streak, 2); assert.equal(kid.last_study_date, today);
  assert.equal((await t.call('GET', `/api/parent/insights/${a.user.id}`, { token: pa })).data.child.streak, 2);
  await R.runReports({ now: { date: today, hour: 21, minute: 0 } });
  const rep = async (id) => ((await Event.findOne({ student: id, type: /report/ }).lean()) || {}).body || ''; const ra = await rep(a.user.id), rb = await rep(b.user.id);
  if (D.isLessonDay(null, today)) { assert.match(ra, /Kunlik dars: bajar(il)?di/i, ra); assert.match(rb, /Kunlik dars: bajarilmadi/i, rb); }
});
