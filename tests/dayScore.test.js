const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t;
before(async () => { t = await H.setup(); });
after(async () => { await t.teardown(); });

test('kun natijasi: saqlanadi, takror yuborish o\'zgartirmaydi, guruhdagi o\'rin to\'g\'ri; boshqa guruh aralashmaydi', async () => {
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  const a = await reg('Ali Bir', '1-guruh'), b = await reg('Vali Ikki', '1-guruh'), c = await reg('Sami Uch', '1-guruh'), x = await reg('Boshqa Guruh', '2-guruh');
  assert.equal((await t.call('POST', '/api/student/day-score', { token: a.token, body: { day: 5, score: 80, sec: 3000 } })).status, 200);
  await t.call('POST', '/api/student/day-score', { token: b.token, body: { day: 5, score: 92, sec: 5000 } });
  await t.call('POST', '/api/student/day-score', { token: c.token, body: { day: 6, score: 80, sec: 2000 } });
  await t.call('POST', '/api/student/day-score', { token: x.token, body: { day: 5, score: 100, sec: 100 } });
  // takror yuborish ballni o'zgartirmaydi
  await t.call('POST', '/api/student/day-score', { token: a.token, body: { day: 5, score: 100, sec: 10 } });
  const ra = (await t.call('GET', '/api/student/day-rank', { token: a.token })).data;
  const rb = (await t.call('GET', '/api/student/day-rank', { token: b.token })).data;
  const rc = (await t.call('GET', '/api/student/day-rank', { token: c.token })).data;
  assert.deepEqual([rb.pos, rc.pos, ra.pos, ra.n], [1, 2, 3, 3]); // teng ballda kam vaqt yuqori
  assert.equal(ra.final, false);
  assert.equal((await t.call('GET', '/api/student/day-rank', { token: x.token })).data.n, 1);
  // noto'g'ri ma'lumot
  assert.equal((await t.call('POST', '/api/student/day-score', { token: a.token, body: { day: 0, score: 50 } })).status, 400);
  assert.equal((await t.call('POST', '/api/student/day-score', { token: a.token, body: { day: 3, score: 150 } })).status, 400);
  assert.equal((await t.call('POST', '/api/student/day-score', { body: { day: 3, score: 50 } })).status, 401);
});
