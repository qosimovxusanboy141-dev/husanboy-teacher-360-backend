const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const D = require('../lib/dayStatus');
let t, admin, adm2, tch;
const today = D.tashkentNow().date;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  await t.call('POST', '/api/staff/administrators', { token: admin, body: { full_name: 'Qabul Opa', phone: '90 717 17 17', password: 'qabul123' } });
  adm2 = await t.withPin((await t.call('POST', '/api/auth/login', { body: { phone: '907171717', password: 'qabul123' } })).data.token, '5678');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Qabul Ustoz', password: 'pass12345', phone: '90 727 27 27', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '907272727', password: 'pass12345' } })).data.token;
});
after(async () => { await t.teardown(); });

test("qabul: ariza → qo'ng'iroq → sinov → keldi → yozildi (hisob + ota-ona kodi), voronka", async () => {
  assert.equal((await t.call('GET', '/api/leads', { token: tch })).status, 403);
  const c = await t.call('POST', '/api/leads', { token: adm2, body: { name: 'Aziz Rahimov', phone: '90 111 22 33', age: 10, level: 'A1', source: 'instagram' } });
  assert.equal(c.status, 201);
  const id = c.data.lead.id;
  assert.equal((await t.call('POST', '/api/leads', { token: admin, body: { name: 'Takror', phone: '901112233' } })).status, 409);
  assert.equal((await t.call('POST', `/api/leads/${id}/enroll`, { token: admin, body: { group: '1-guruh' } })).status, 400);
  assert.equal((await t.call('PATCH', `/api/leads/${id}`, { token: adm2, body: { status: 'came' } })).status, 400);
  assert.equal((await t.call('PATCH', `/api/leads/${id}`, { token: adm2, body: { status: 'called', note: 'Onasi bilan gaplashildi' } })).status, 200);
  assert.equal((await t.call('PATCH', `/api/leads/${id}`, { token: adm2, body: { status: 'trial', trial_date: D.addDays(today, -1) } })).status, 400);
  assert.equal((await t.call('PATCH', `/api/leads/${id}`, { token: adm2, body: { status: 'trial', trial_date: today, trial_time: '15:00', trial_group: '1-guruh' } })).status, 200);
  assert.ok((await t.call('GET', '/api/events', { token: tch })).data.events.some((e) => e.type === 'trial_lesson' && /Aziz/.test(e.title)));
  const l = await t.call('GET', '/api/leads?status=open', { token: adm2 });
  assert.equal(l.data.leads[0].id, id);
  assert.equal((await t.call('PATCH', `/api/leads/${id}`, { token: adm2, body: { status: 'came' } })).status, 200);
  const e = await t.call('POST', `/api/leads/${id}/enroll`, { token: adm2, body: {} });
  assert.equal(e.status, 201);
  assert.equal(e.data.group, '1-guruh');
  assert.match(e.data.password, /^\d{6}$/);
  assert.match(e.data.parent_code, /^\d{6}$/);
  const lg = await t.call('POST', '/api/auth/login', { body: { full_name: e.data.full_name, password: e.data.password } });
  assert.equal(lg.status, 200);
  assert.equal((await t.call('POST', '/api/auth/parent-register', { body: { phone: '90 111 22 33', code: e.data.parent_code, password: 'ota123456' } })).status, 201);
  assert.equal((await t.call('POST', `/api/leads/${id}/enroll`, { token: adm2, body: {} })).status, 400);

  const c2 = await t.call('POST', '/api/leads', { token: admin, body: { name: 'Nodira', phone: '90 444 55 66', source: 'telegram' } });
  assert.equal((await t.call('PATCH', `/api/leads/${c2.data.lead.id}`, { token: admin, body: { status: 'lost' } })).status, 400);
  assert.equal((await t.call('PATCH', `/api/leads/${c2.data.lead.id}`, { token: admin, body: { status: 'lost', lost_reason: 'Narx qimmat' } })).status, 200);

  const f = (await t.call('GET', '/api/leads/funnel', { token: admin })).data;
  assert.equal(f.total, 2);
  assert.deepEqual(f.steps.map((s) => s.n), [2, 1, 1, 1, 1]);
  assert.equal(f.conversion, 50);
  assert.equal(f.lost[0].reason, 'Narx qimmat');
  assert.equal(f.sources.find((s) => s.key === 'instagram').enrolled, 1);
});
