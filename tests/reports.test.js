const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const R = require('../lib/reports');
const D = require('../lib/dayStatus');
let t, admin, s1, tch, par;
const today = D.tashkentNow().date;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Hisobot Bir', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Hisobot Ustoz', password: 'pass12345', phone: '90 777 66 55', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '907776655', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 555 44 33', code, password: 'ota123456' } })).data.token;
  await t.call('PATCH', '/api/schedule/week', { token: admin, body: { group: '1-guruh', lesson_days: [1, 2, 3, 4, 5, 6, 7] } }); // test har qanday kunda (yakshanba ham) dars kuni bo'lsin
  await t.call('PUT', '/api/journal/mark', { token: tch, body: { student_id: s1.user.id, date: today, status: 'late', late_min: 10 } });
  await t.call('POST', '/api/journal/book', { token: tch, body: { group: '1-guruh', level: 'A1', unit: 1, day: 1, rows: [{ student_id: s1.user.id, items: [{ ex: 'g', title: 'Grammatika: am/are', total: 10, correct: 8 }] }] } });
});
after(async () => { await t.teardown(); });
const reports = async (tok) => (await t.call('GET', '/api/events?type=report', { token: tok })).data.events;

test("hisobotlar: ota-ona kunlik/haftalik/oylik, ustoz va rahbar; bir kunda bir marta", async () => {
  const out = await R.runReports({ now: { date: today, hour: 22, minute: 0 }, only: ['pd', 'pw', 'pm', 'td', 'cd', 'cw'] });
  assert.equal(out.pd, 1); assert.equal(out.td, 1); assert.equal(out.cd, 1);
  const p = await reports(par);
  const daily = p.find((e) => /kunlik hisobot/.test(e.title));
  assert.match(daily.body, /Darsga kechikdi \(10 daqiqa\)/); assert.match(daily.body, /Kitob mashqlari: 8\/10 \(80%\)/);
  assert.ok(p.some((e) => /haftalik hisobot/.test(e.title))); assert.ok(p.some((e) => /oylik hisobot/.test(e.title)));
  const tr = (await reports(tch)).find((e) => e.data.kind === 'teacher');
  assert.match(tr.body, /1-guruh: 1\/1 keldi/);
  const c = (await reports(admin)).filter((e) => /^Rahbar/.test(e.title));
  assert.equal(c.length, 2); assert.match(c[0].body + c[1].body, /Davomat: 100%/);
  // takror ishga tushsa — yangi hisobot yo'q
  const again = await R.runReports({ now: { date: today, hour: 22, minute: 0 }, only: ['pd', 'td', 'cd'] });
  assert.deepEqual(again, {});
  // vaqt kelmagan bo'lsa ishlamaydi
  const later = await R.runReports({ now: { date: D.addDays(today, 1), hour: 9, minute: 0 } }); delete later.mc; delete later.rk; assert.deepEqual(later, {}); // mc (oy yopish) va rk (dushanba xavf ro'yxati) sanaga bog'liq
});
