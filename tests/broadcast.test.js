const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, s2, tch, par;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Xabar Bir', '1-guruh'); s2 = await reg('Xabar Ikki', '2-guruh');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Xabar Ustoz', password: 'pass12345', phone: '90 333 22 11', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '903332211', password: 'pass12345' } })).data.token;
  const code = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 111 22 33', code, password: 'ota123456' } })).data.token;
});
after(async () => { await t.teardown(); });
const VOICE = 'data:audio/webm;codecs=opus;base64,' + Buffer.from('fake-opus-bytes').toString('base64');

test("xabar: guruh ota-onalari va o'quvchilariga, ovoz, o'qildi belgisi", async () => {
  const r = await t.call('POST', '/api/bc', { token: tch, body: { groups: ['1-guruh', '2-guruh'], roles: ['student', 'parent'], text: 'Ertaga dars 15:00 da', voice: VOICE, sec: 12 } });
  assert.equal(r.status, 201); assert.equal(r.data.to, 2); // 2-guruh ustozniki emas: s1 + ota-onasi
  const pin = (await t.call('GET', '/api/bc/inbox', { token: par })).data;
  assert.equal(pin.unread, 1); assert.equal(pin.messages[0].voice, true); assert.equal(pin.messages[0].sec, 12);
  const s2t = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Xabar Ikki', password: 'pass1234' } })).data.token;
  assert.equal((await t.call('GET', '/api/bc/inbox', { token: s2t })).data.messages.length, 0);
  // ovoz: qabul qiluvchi oladi, boshqa odam ololmaydi
  const id = pin.messages[0].id;
  const v = await fetch(`${t.base}/api/bc/${id}/voice`, { headers: { authorization: `Bearer ${par}` } });
  assert.equal(v.status, 200); assert.equal(Buffer.from(await v.arrayBuffer()).toString(), 'fake-opus-bytes');
  assert.equal((await fetch(`${t.base}/api/bc/${id}/voice`, { headers: { authorization: `Bearer ${s2t}` } })).status, 403);
  await t.call('POST', `/api/bc/${id}/read`, { token: par });
  await t.call('POST', `/api/bc/${id}/read`, { token: par });
  const sent = (await t.call('GET', '/api/bc/sent', { token: tch })).data.messages[0];
  assert.equal(sent.read_count, 1); assert.equal(sent.total, 2); assert.equal(sent.unread.length, 1);
  assert.equal((await t.call('GET', '/api/bc/sent', { token: admin })).data.messages.length, 1);
  assert.equal((await t.call('GET', '/api/bc/sent', { token: par })).status, 403);
});

test("xabar: cheklovlar (bo'sh, katta ovoz, begona o'quvchi, ota-ona yubora olmaydi)", async () => {
  assert.equal((await t.call('POST', '/api/bc', { token: tch, body: { groups: ['1-guruh'], roles: ['student'] } })).status, 400);
  assert.equal((await t.call('POST', '/api/bc', { token: tch, body: { groups: ['1-guruh'], roles: ['student'], voice: 'data:text/html;base64,AAAA' } })).status, 400);
  assert.equal((await t.call('POST', '/api/bc', { token: tch, body: { groups: ['1-guruh'], roles: ['student'], voice: VOICE, sec: 90 } })).status, 400);
  assert.equal((await t.call('POST', '/api/bc', { token: tch, body: { user_ids: [s2.user.id], text: 'salom' } })).status, 400);
  assert.equal((await t.call('POST', '/api/bc', { token: par, body: { groups: ['1-guruh'], roles: ['student'], text: 'x' } })).status, 403);
  assert.equal((await t.call('POST', '/api/bc', { token: tch, body: { user_ids: [s1.user.id], text: 'Shaxsiy' } })).data.to, 1);
});

test("xabar: tanlangan o'quvchining ota-onasiga", async () => {
  const r = await t.call('POST', '/api/bc', { token: tch, body: { students: [s1.user.id, s2.user.id], roles: ['parent'], text: 'Uchrashuvga keling' } });
  assert.equal(r.status, 201); assert.equal(r.data.to, 1);
  const m = (await t.call('GET', '/api/bc/inbox', { token: par })).data.messages[0];
  assert.equal(m.label, 'Xabar Bir (ota-onasi)');
});
