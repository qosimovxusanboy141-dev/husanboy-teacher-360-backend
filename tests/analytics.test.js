const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const D = require('../lib/dayStatus');
let t, admin, s1, tch, par;
const today = D.tashkentNow().date;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  s1 = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Tahlil Bir', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Tahlil Ustoz', password: 'pass12345', phone: '90 121 21 21', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '901212121', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 121 21 21', code, password: 'ota123456' } })).data.token;
  for (const n of [0, 1]) await t.call('PUT', '/api/journal/mark', { token: tch, body: { student_id: s1.user.id, date: D.addDays(today, -n), status: 'absent' } });
});
after(async () => { await t.teardown(); });

test("tahlil: KPI, xavf, ota-ona faolligi, Excel; faqat rahbar", async () => {
  assert.equal((await t.call('GET', '/api/analytics/kpi', { token: tch })).status, 403);
  const k = (await t.call('GET', '/api/analytics/kpi', { token: admin })).data;
  const tk = k.teachers.find((x) => x.full_name === 'Tahlil Ustoz');
  assert.equal(tk.students, 1); assert.equal(tk.attendance, 0); assert.ok(tk.journal > 0);
  const r = (await t.call('GET', '/api/analytics/risk', { token: admin })).data.students.find((x) => x.full_name === 'Tahlil Bir');
  assert.ok(r.score >= 20); assert.ok(r.why.some((w) => /2 marta kelmagan/.test(w)));
  await t.call('GET', '/api/bc/inbox', { token: par });
  const p = (await t.call('GET', '/api/analytics/parents', { token: admin })).data.parents[0];
  assert.deepEqual(p.children, ['Tahlil Bir']); assert.equal(p.active, 'faol');
  const x = await fetch(`${t.base}/api/analytics/export?days=14`, { headers: { authorization: `Bearer ${admin}` } });
  assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const buf = Buffer.from(await x.arrayBuffer()); assert.equal(buf.slice(0, 2).toString(), 'PK');
  const R = require('../lib/reports');
  assert.ok((await R.churnAlerts(today)) >= 0);
});

test("o'quvchi pasporti: PDF; ota-ona, ustoz, rahbar, o'zi — ha; begona — yo'q", async () => {
  const get = (tok) => fetch(`${t.base}/api/passport/${s1.user.id}`, { headers: { authorization: `Bearer ${tok}` } });
  for (const tok of [admin, tch, par, s1.token]) { const r = await get(tok); assert.equal(r.status, 200); assert.equal(Buffer.from(await r.arrayBuffer()).slice(0, 4).toString(), '%PDF'); }
  const other = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Begona Bola', password: 'pass1234', group_name: '2-guruh' } })).data.token;
  assert.equal((await get(other)).status, 403);
  require('fs').writeFileSync('/tmp/pasport_test.pdf', Buffer.from(await (await get(admin)).arrayBuffer()));
});

test("natijalar: haftalik/oylik/umumiy reyting va guruhlar", async () => {
  await t.call('POST', '/api/student/day-score', { token: s1.token, body: { day: 1, score: 88 } });
  for (const period of ['week', 'month', 'all']) {
    const r = (await t.call('GET', `/api/student/standings?period=${period}`, { token: s1.token })).data;
    assert.equal(r.me.pts, 88); assert.equal(r.me.rank, 1); assert.equal(r.top[0].full_name, 'Tahlil Bir');
    assert.equal(r.groups[0].group, '1-guruh');
    if (period === 'week') assert.ok(new Date(r.resets_at) > new Date());
  }
});
