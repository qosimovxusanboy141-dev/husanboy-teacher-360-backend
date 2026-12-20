const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const Announcement = require('../models/Announcement');
let t, admin, s1, s2, tch, par;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Elon Bir', '1-guruh'); s2 = await reg('Elon Ikki', '2-guruh');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Elon Ustoz', password: 'pass12345', phone: '90 222 33 44', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '902223344', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 555 66 77', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });
const feed = async (tok) => (await t.call('GET', '/api/ann/feed', { token: tok })).data.announcements.map((a) => a.title);

test("rahbar e'loni darhol chiqadi, auditoriya va guruh bo'yicha", async () => {
  assert.equal((await t.call('POST', '/api/ann', { token: admin, body: { title: '' } })).status, 400);
  assert.equal((await t.call('POST', '/api/ann', { token: admin, body: { title: 'X', link: 'http://bad.uz' } })).status, 400);
  assert.equal((await t.call('POST', '/api/ann', { token: admin, body: { title: 'X', groups: ["yo'q"] } })).status, 400);
  const a = await t.call('POST', '/api/ann', { token: admin, body: { title: 'Bayram tadbiri', kind: 'event', rsvp: true, audience: 'both', pinned: true, link: 'https://t.me/x' } });
  assert.equal(a.status, 201); assert.equal(a.data.announcement.state, 'live');
  await t.call('POST', '/api/ann', { token: admin, body: { title: 'Faqat 2-guruh', groups: ['2-guruh'] } });
  await t.call('POST', '/api/ann', { token: admin, body: { title: 'Ota-onalar majlisi', audience: 'parents' } });
  assert.deepEqual(await feed(s1.token), ['Bayram tadbiri']);
  assert.deepEqual((await feed(s2.token)).sort(), ['Bayram tadbiri', 'Faqat 2-guruh']);
  assert.deepEqual((await feed(par)).sort(), ['Bayram tadbiri', 'Ota-onalar majlisi']);
  const id = a.data.announcement.id;
  const r = await t.call('POST', `/api/ann/${id}/rsvp`, { token: s1.token, body: { going: true } });
  assert.deepEqual(r.data, { going: 1, i_going: true });
  await t.call('POST', `/api/ann/${id}/view`, { token: par });
  const m = (await t.call('GET', '/api/ann/manage', { token: admin })).data.announcements.find((x) => x.id === id);
  assert.equal(m.going, 1); assert.equal(m.views, 2);
  assert.equal((await t.call('GET', '/api/ann/feed', { token: admin })).status, 403);
});

test("ustoz e'loni: tasdiq kutadi, 30 daqiqada o'zi chiqadi, rad etilsa chiqmaydi", async () => {
  assert.equal((await t.call('POST', '/api/ann', { token: tch, body: { title: 'Begona', groups: ['2-guruh'] } })).status, 403);
  const a = await t.call('POST', '/api/ann', { token: tch, body: { title: 'Ertaga imtihon', kind: 'exam', pinned: true } });
  assert.equal(a.status, 201);
  assert.equal(a.data.announcement.state, 'pending');
  assert.deepEqual(a.data.announcement.groups, ['1-guruh']);
  assert.equal(a.data.announcement.pinned, false);
  assert.ok(!(await feed(s1.token)).includes('Ertaga imtihon'));
  // rahbar tasdiqlaydi -> darhol
  assert.equal((await t.call('POST', `/api/ann/${a.data.announcement.id}/approve`, { token: tch })).status, 403);
  assert.equal((await t.call('POST', `/api/ann/${a.data.announcement.id}/approve`, { token: admin })).status, 200);
  assert.ok((await feed(s1.token)).includes('Ertaga imtihon'));
  // ikkinchisi: 30 daqiqa o'tdi -> o'zi chiqadi
  const b = await t.call('POST', '/api/ann', { token: tch, body: { title: 'Avto chiqadi' } });
  assert.ok(!(await feed(s1.token)).includes('Avto chiqadi'));
  await Announcement.updateOne({ _id: b.data.announcement.id }, { auto_at: new Date(Date.now() - 1000) });
  assert.ok((await feed(s1.token)).includes('Avto chiqadi'));
  // uchinchisi: rad etildi -> 30 daqiqadan keyin ham chiqmaydi
  const c = await t.call('POST', '/api/ann', { token: tch, body: { title: 'Rad etiladi' } });
  await t.call('POST', `/api/ann/${c.data.announcement.id}/reject`, { token: admin });
  await Announcement.updateOne({ _id: c.data.announcement.id }, { auto_at: new Date(Date.now() - 1000) });
  assert.ok(!(await feed(s1.token)).includes('Rad etiladi'));
  // ustoz tahrirlasa qaytadan tasdiqqa tushadi; to'xtatsa yo'qoladi
  const e = await t.call('PATCH', `/api/ann/${a.data.announcement.id}`, { token: tch, body: { title: 'Imtihon soat 10 da' } });
  assert.equal(e.data.announcement.state, 'pending');
  await t.call('POST', `/api/ann/${a.data.announcement.id}/approve`, { token: admin });
  await t.call('POST', `/api/ann/${a.data.announcement.id}/stop`, { token: tch });
  assert.ok(!(await feed(s1.token)).includes('Imtihon soat 10 da'));
  // ustoz boshqaning e'lonini o'zgartira olmaydi, faqat o'zinikini ko'radi
  const adminAnn = (await t.call('GET', '/api/ann/manage', { token: admin })).data.announcements.find((x) => x.author_role === 'admin');
  assert.equal((await t.call('DELETE', `/api/ann/${adminAnn.id}`, { token: tch })).status, 404);
  assert.ok((await t.call('GET', '/api/ann/manage', { token: tch })).data.announcements.every((x) => x.mine));
});
