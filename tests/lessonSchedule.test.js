const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const D = require('../lib/dayStatus');
let t, admin, s1, tch, par;
const today = D.tashkentNow().date;
const nextWd = (wd, from = today) => { let d = D.addDays(from, 1); while (D.weekdayOf(d) !== wd) d = D.addDays(d, 1); return d; };
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Jadval Bir', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Jadval Ustoz', password: 'pass12345', phone: '90 989 89 89', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '909898989', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 989 89 89', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });

test("jadval: haftalik kunlar, bekor qilish, ko'chirish, qo'shimcha dars, qaytarish va xabar", async () => {
  assert.equal((await t.call('PATCH', '/api/schedule/week', { token: tch, body: { group: '1-guruh', lesson_days: [1, 3, 5] } })).status, 403);
  assert.equal((await t.call('PATCH', '/api/schedule/week', { token: admin, body: { group: '1-guruh', lesson_days: [1, 3, 5], lesson_time: '15:00' } })).status, 200);
  const mon = nextWd(1), tue = nextWd(2, mon), wed = nextWd(3, mon);
  let g = (await t.call('GET', '/api/schedule', { token: s1.token })).data.groups;
  assert.equal(g.length, 1); assert.equal(g[0].lesson_time, '15:00'); assert.equal(g[0].can_edit, false);
  assert.ok(g[0].next.find((x) => x.date === mon && x.state === 'lesson'));
  assert.equal((await t.call('POST', '/api/schedule/change', { token: s1.token, body: { group: '1-guruh', kind: 'cancel', date: mon } })).status, 403);
  assert.equal((await t.call('POST', '/api/schedule/change', { token: tch, body: { group: '1-guruh', kind: 'cancel', date: tue } })).status, 400);
  assert.equal((await t.call('POST', '/api/schedule/change', { token: tch, body: { group: '1-guruh', kind: 'move', date: mon, to_date: tue, time: '16:30', reason: 'Bayram' } })).status, 200);
  g = (await t.call('GET', '/api/schedule', { token: par })).data.groups[0];
  assert.equal(g.next.find((x) => x.date === mon).state, 'moved');
  const moved = g.next.find((x) => x.date === tue); assert.equal(moved.state, 'moved_here'); assert.equal(moved.time, '16:30');
  const ev = (await t.call('GET', '/api/events', { token: par })).data.events.find((e) => e.type === 'schedule');
  assert.match(ev.title, /ko'chirildi/);
  // bekor qilingan kun jurnalda dars kuni emas
  const j = (await t.call('GET', "/api/journal", { token: tch })).data;
  assert.ok(!j.dates.includes(mon)); assert.ok(j.dates.includes(tue));
  assert.equal((await t.call('POST', '/api/schedule/change', { token: tch, body: { group: '1-guruh', kind: 'cancel', date: wed, reason: 'Ustoz kasal' } })).status, 200);
  assert.equal((await t.call('POST', '/api/schedule/change', { token: tch, body: { group: '1-guruh', kind: 'undo', date: tue } })).status, 200);
  g = (await t.call('GET', '/api/schedule', { token: tch })).data.groups[0];
  assert.equal(g.next.find((x) => x.date === mon).state, 'lesson'); assert.ok(!g.next.find((x) => x.date === tue));
  assert.equal(g.next.find((x) => x.date === wed).state, 'cancelled');
  assert.equal((await t.call('POST', '/api/schedule/change', { token: tch, body: { group: '1-guruh', kind: 'extra', date: tue, time: '10:00' } })).status, 200);
  g = (await t.call('GET', '/api/schedule', { token: tch })).data.groups[0];
  assert.equal(g.next.find((x) => x.date === tue).state, 'extra');
});
