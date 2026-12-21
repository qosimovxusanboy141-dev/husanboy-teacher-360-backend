const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, s2, tch, par;
const day = (n) => new Date(Date.now() + 5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Jurnal Bir', '1-guruh'); s2 = await reg('Jurnal Ikki', '2-guruh');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Jurnal Ustoz', password: 'pass12345', phone: '90 444 55 66', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '904445566', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 777 88 99', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });
const mark = (tok, body) => t.call('PUT', '/api/journal/mark', { token: tok, body });

test("jurnal: 2 haftalik sanalar, kechikish daqiqasi, sana qoidalari, izoh va tarix", async () => {
  const v = await t.call('GET', '/api/journal', { token: tch });
  assert.equal(v.status, 200); assert.equal(v.data.group, '1-guruh');
  assert.equal(v.data.dates.length, 15); assert.equal(v.data.dates[7], v.data.today);
  assert.deepEqual(v.data.students.map((s) => s.full_name), ['Jurnal Bir']);
  assert.equal((await mark(tch, { student_id: s1.user.id, date: day(0), status: 'late', late_min: 15 })).status, 200);
  let m = (await t.call('GET', '/api/journal', { token: tch })).data.marks[0];
  assert.equal(m.status, 'late'); assert.equal(m.late_min, 15);
  // qoidalar
  assert.equal((await mark(tch, { student_id: s1.user.id, date: day(-9), status: 'present' })).status, 403);
  assert.equal((await mark(admin, { student_id: s1.user.id, date: day(-9), status: 'present' })).status, 200);
  assert.equal((await mark(tch, { student_id: s1.user.id, date: day(3), status: 'present' })).status, 403);
  assert.equal((await mark(tch, { student_id: s2.user.id, date: day(0), status: 'present' })).status, 403);
  // faollik va izoh
  assert.equal((await t.call('PUT', '/api/journal/note', { token: tch, body: { student_id: s1.user.id, date: day(0), participation: 4.5, note: 'Darsda faol' } })).status, 200);
  assert.equal((await t.call('PUT', '/api/journal/note', { token: tch, body: { student_id: s1.user.id, date: day(0), participation: 9 } })).status, 400);
  m = (await t.call('GET', '/api/journal', { token: tch })).data.marks.find((x) => x.date === day(0));
  assert.equal(m.participation, 4.5); assert.equal(m.note, 'Darsda faol');
  // tarix: faqat rahbar
  assert.equal((await t.call('GET', '/api/journal/log', { token: tch })).status, 403);
  const lg = (await t.call('GET', '/api/journal/log', { token: admin })).data.log;
  assert.ok(lg.some((x) => x.field === 'davomat' && x.to === 'Kechikdi 15m'));
  assert.ok(lg.some((x) => x.field === 'izoh' && x.to === 'Darsda faol'));
});

test("sababli: ota-ona tasdiqlaydi yoki rad etadi (rad etilsa — sababsiz)", async () => {
  // yakshanba dars kuni emas — oxirgi dars kunini olamiz
  let prevLesson = day(-1); for (let n = 1; n < 7; n++) { const d = day(-n); if (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) { prevLesson = d; break; } }
  await mark(tch, { student_id: s1.user.id, date: prevLesson, status: 'excused', reason: 'Shifokorda' });
  let ex = (await t.call('GET', '/api/parent/excuses', { token: par })).data.excuses;
  assert.equal(ex.length, 1); assert.equal(ex[0].reason, 'Shifokorda');
  assert.equal((await t.call('POST', `/api/parent/excuses/${ex[0].id}`, { token: par, body: { confirm: false } })).data.state, 'denied');
  const m = (await t.call('GET', '/api/journal', { token: tch })).data.marks.find((x) => x.date === prevLesson);
  assert.equal(m.status, 'absent'); assert.equal(m.parent_state, 'denied');
  assert.ok((await t.call('GET', '/api/events', { token: tch })).data.events.some((e) => e.type === 'excuse' && e.severity === 'critical'));
  // kelajakka oldindan sababli + tasdiq
  await mark(tch, { student_id: s1.user.id, date: day(2), status: 'excused', reason: 'Safarda' });
  ex = (await t.call('GET', '/api/parent/excuses', { token: par })).data.excuses;
  assert.equal((await t.call('POST', `/api/parent/excuses/${ex[0].id}`, { token: par, body: { confirm: true } })).data.state, 'confirmed');
  assert.equal((await t.call('POST', `/api/parent/excuses/${ex[0].id}`, { token: par, body: { confirm: true } })).status, 404);
});

test("kitob mashqlari bali: hisoblanadi, ota-onaga hisobot boradi", async () => {
  const r = await t.call('POST', '/api/journal/book', { token: tch, body: { group: '1-guruh', level: 'A1', unit: 1, day: 2, rows: [
    { student_id: s1.user.id, items: [{ ex: 'g1', title: 'am yoki are?', total: 6, correct: 5 }, { ex: 'h1', title: 'Qisqa shakl', total: 5, correct: 2 }] },
    { student_id: s2.user.id, items: [{ ex: 'g1', title: 'x', total: 6, correct: 6 }] } ] } });
  assert.equal(r.status, 200); assert.equal(r.data.saved, 1);
  const p = (await t.call('GET', '/api/events', { token: par })).data.events.find((e) => e.type === 'book_score');
  assert.match(p.title, /7\/11 \(64%\)/); assert.match(p.body, /Qiyinchilik: Qisqa shakl/);
  assert.equal((await t.call('POST', '/api/journal/book', { token: tch, body: { group: '2-guruh', level: 'A1', unit: 1, day: 2, rows: [] } })).status, 403);
  const v = (await t.call('GET', '/api/journal', { token: tch })).data.students[0];
  assert.equal(v.book.pct, 64);
});
