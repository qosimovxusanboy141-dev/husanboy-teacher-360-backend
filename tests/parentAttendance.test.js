const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, s2, tch, tch2, par, par2;
const day = (n) => new Date(Date.now() + 5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data.user.id;
  s1 = await reg('Bola Bir', '1-guruh'); s2 = await reg('Bola Ikki', '2-guruh');
  const teacher = async (n, ph, g) => { await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: n, password: 'pass12345', phone: ph, groups: [g] } }); return (await t.call('POST', '/api/auth/login', { body: { phone: ph, password: 'pass12345' } })).data.token; };
  tch = await teacher('Ustoz Bir', '904445501', '1-guruh'); tch2 = await teacher('Ustoz Ikki', '904445502', '2-guruh');
  const parent = async (s, ph) => { const code = (await t.call('POST', `/api/staff/students/${s}/parent-code`, { token: admin })).data.code; return (await t.call('POST', '/api/auth/parent-register', { body: { phone: ph, code, password: 'ota123456' } })).data.token; };
  par = await parent(s1, '937778801'); par2 = await parent(s2, '937778802');
});
after(async () => { await t.teardown(); });
const mark = (date, status, x) => t.call('PUT', '/api/journal/mark', { token: admin, body: { student_id: s1, date, status, ...x } });
const get = (tok = par, child = s1, m = '') => t.call('GET', `/api/parent/attendance?child=${child}&m=${m}`, { token: tok });
const ask = (date, reason, tok = par, child = s1) => t.call('POST', '/api/parent/attendance/reason', { token: tok, body: { child, date, reason } });
const answer = (date, accept, tok = tch) => t.call('POST', '/api/journal/ask', { token: tok, body: { student_id: s1, date, accept } });
const doc = async (date) => (await require('../models/Attendance').findOne({ user: s1, date }).lean());

test("ota-ona faqat o'z farzandining davomatini ko'radi; oy, foiz va dars kunlari to'g'ri", async () => {
  await mark('2026-10-05', 'present'); await mark('2026-10-06', 'late', { late_min: 10 }); await mark('2026-10-07', 'absent'); await mark('2026-10-08', 'excused', { reason: 'Kasal' }); await mark('2026-09-30', 'absent');
  const r = await get(par, s1, '2026-10');
  assert.equal(r.status, 200); assert.equal(r.data.stats.pct, 67); assert.equal(r.data.days.length, 4); assert.equal(r.data.lessons.length, 27);
  assert.equal(r.data.days.find((x) => x.date === '2026-10-07').can_ask, false); // eski kun
  assert.equal((await get(par2, s1)).status, 404); assert.equal((await get(par, s2)).status, 404); assert.equal((await get(tch, s1)).status, 403); assert.equal((await get(par, 'x')).status, 404);
  assert.equal((await get(par, s1, '2026-13')).data.month, day(0).slice(0, 7));
});

test("sabab: faqat «kelmadi» kuniga, 7 kun ichida; ustoz qabul qilsa sababli bo'ladi", async () => {
  await mark(day(-1), 'absent'); await mark(day(-2), 'present'); await mark(day(-9), 'absent');
  assert.equal((await ask(day(-1), ' ')).status, 400); assert.equal((await ask(day(-2), 'Kasal')).status, 409); assert.equal((await ask(day(-9), 'Kasal')).status, 403); assert.equal((await ask(day(-3), 'Kasal')).status, 409);
  assert.equal((await ask(day(-1), 'Kasal', par2)).status, 404);
  assert.equal((await ask(day(-1), 'Kasal')).status, 200); assert.equal((await ask(day(-1), 'Safarda')).status, 409); // ikkinchi marta — javob kutilmoqda
  assert.ok((await t.call('GET', '/api/events', { token: tch })).data.events.some((e) => e.title.includes('ota-ona sabab yozdi')));
  const row = (await t.call('GET', '/api/journal/table?mode=week', { token: tch })).data.m[s1].find((x) => x[0] === day(-1)); assert.equal(row[2].ask_state, 'pending'); assert.equal(row[2].ask_reason, 'Kasal');
  assert.equal((await answer(day(-1), true, tch2)).status, 403); assert.equal((await answer(day(-1), true, par)).status, 403); assert.equal((await t.call('POST', '/api/journal/ask', { token: tch, body: { student_id: s1, date: day(-1) } })).status, 400);
  assert.equal((await answer(day(-1), true)).status, 200); assert.equal((await answer(day(-1), true)).status, 409);
  const a = await doc(day(-1)); assert.equal(a.status, 'excused'); assert.equal(a.reason, 'Kasal'); assert.equal(a.parent_state, 'confirmed'); assert.equal(a.ask_state, 'accepted');
  const ev = (await t.call('GET', '/api/events', { token: par })).data.events; assert.ok(ev.some((e) => e.title.includes('sababni qabul qildi'))); assert.ok(!ev.some((e) => e.title.includes('Darsga kelmadi') && e.body.includes(`${day(-1).slice(8)}.${day(-1).slice(5, 7)}`)));
  assert.equal((await t.call('GET', '/api/parent/excuses', { token: par })).data.excuses.filter((x) => x.date === day(-1)).length, 0); // o'zi yozgan sabab qayta so'ralmaydi
});

test("rad etilsa kelmadi qoladi va qayta yozish mumkin; ustoz belgini o'zgartirsa so'rov bekor; o'zi sababli bossa — qabul", async () => {
  await mark(day(-3), 'absent'); await ask(day(-3), 'Safarda');
  assert.equal((await answer(day(-3), false)).status, 200); let a = await doc(day(-3)); assert.equal(a.status, 'absent'); assert.equal(a.ask_state, 'declined');
  assert.equal((await ask(day(-3), "Shifokorda edi")).status, 200);
  await mark(day(-3), 'absent'); assert.equal((await doc(day(-3))).ask_state, 'pending'); // o'sha holat qayta bosilsa so'rov yo'qolmaydi
  await mark(day(-3), 'present'); a = await doc(day(-3)); assert.equal(a.ask_state, null); assert.equal(a.ask_reason, ''); assert.equal((await answer(day(-3), true)).status, 409);
  await mark(day(-3), 'absent'); await ask(day(-3), 'Musobaqada'); await mark(day(-3), 'excused');
  a = await doc(day(-3)); assert.equal(a.reason, 'Musobaqada'); assert.equal(a.parent_state, 'confirmed'); assert.equal(a.ask_state, 'accepted');
});

test("umumiy telefon: push tokeni saqlangan profillarda qoladi, begonadan olinadi", async () => {
  const User = require('../models/User'), tok = 'T'.repeat(40), has = async (id) => ((await User.findById(id).select('+push_tokens').lean()).push_tokens || []).includes(tok);
  const st = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Bola Bir', group_name: '1-guruh', password: 'pass1234' } })).data.token;
  const pid = String((await User.findOne({ children: s1 }).lean())._id);
  await t.call('POST', '/api/push/token', { token: st, body: { token: tok } }); assert.equal(await has(s1), true);
  await t.call('POST', '/api/push/token', { token: par, body: { token: tok, keep: [s1, 'yomon', { $ne: 1 }] } }); assert.equal(await has(s1), true); assert.equal(await has(pid), true);
  await t.call('POST', '/api/push/token', { token: par, body: { token: tok } }); assert.equal(await has(s1), false);
});
