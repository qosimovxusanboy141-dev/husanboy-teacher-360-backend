const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const Ann = require('../models/Announcement');
let t, admin, teacher, st;
before(async () => {
  t = await H.setup(); admin = await t.makeAdmin();
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Yangi Ustoz', password: 'pass12345', phone: '90 717 17 18', groups: ['1-guruh'] } });
  teacher = (await t.call('POST', '/api/auth/login', { body: { login: '907171718', password: 'pass12345' } })).data.token;
  await t.makeStudent('Lola Nazarova');
  st = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Lola Nazarova', password: 'pass1234' } })).data.token;
});
after(async () => { await t.teardown(); });

test("Yangiliklar: rahbar darhol, ustoz tasdiqdan keyin; muddati o'tgani arxivda; hamma rollar", async () => {
  const day = 864e5, now = Date.now();
  assert.ok(teacher);
  const a = await t.call('POST', '/api/ann', { token: admin, body: { title: 'Yangi filial ochildi', body: 'x'.repeat(1200), kind: 'news', pinned: true, audience: 'both' } });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  const tp = await t.call('POST', '/api/ann', { token: teacher, body: { title: 'Guruh sayohati', body: 'Juma', kind: 'event', audience: 'both' } });
  assert.equal(tp.status, 201);
  await Ann.create({ author: (await H.User.findOne({ role: 'admin' }))._id, author_role: 'admin', title: 'Eski yangilik', starts_at: new Date(now - 10 * day), ends_at: new Date(now - 5 * day), status: 'approved' });
  let r = await t.call('GET', '/api/ann/news', { token: st });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.items.map((x) => x.title), ['Yangi filial ochildi', 'Eski yangilik']); // ustozniki hali tasdiqlanmagan
  assert.equal(r.data.items[0].pinned, true);
  const id = (await Ann.findOne({ title: 'Guruh sayohati' }))._id;
  await t.call('POST', `/api/ann/${id}/approve`, { token: admin });
  r = await t.call('GET', '/api/ann/news', { token: teacher });
  assert.equal(r.status, 200); assert.equal(r.data.items.length, 3);
  assert.equal((await t.call('GET', '/api/ann/news', { token: admin })).data.items.length, 3);
});
