const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, User } = require('./helpers');

let t, admin, s1;
before(async () => {
  t = await setup();
  admin = await t.makeAdmin();
  s1 = await t.makeStudent('Jadval Bola', 'pass1234', '1-guruh');
});
after(async () => { await t.teardown(); });

test('kurs jadvali: 360 kun (A1–B2), imtihon kunlari belgilangan, o\'quvchi ham ko\'radi, to\'lov ma\'lumoti yo\'q', async () => {
  const a = await t.call('GET', '/api/admin/schedule', { token: admin });
  assert.equal(a.status, 200);
  assert.equal(a.data.days.length, 360);
  assert.equal(a.data.days[0].level_label, 'A1');
  assert.match(a.data.days[0].book_ref, /^Kitob: /);
  assert.equal(a.data.days[0].grammar, 'G01 · To be: am / is / are');
  assert.equal(a.data.days[0].students_here, 1);
  assert.equal(a.data.days[89].type, 'final_exam');
  assert.deepEqual(a.data.levels.map((l) => l.total), [90, 90, 90, 90]);
  const s = await t.call('GET', '/api/student/schedule', { token: s1.token });
  assert.equal(s.status, 200);
  assert.equal(s.data.current_day, 1);
  assert.ok(!JSON.stringify(s.data).match(/payment|amount|subscription/i));
  assert.equal((await t.call('GET', '/api/admin/schedule', { token: s1.token })).status, 403);
});

test("to'lov: summa va izoh saqlanadi, oylik hisobotga tushadi, o'quvchi ko'ra olmaydi", async () => {
  assert.equal((await t.call('POST', `/api/billing/students/${s1.user.id}/pay`, { token: admin, body: { days: 30, amount: -5 } })).status, 400);
  const ok = await t.call('POST', `/api/billing/students/${s1.user.id}/pay`, { token: admin, body: { days: 30, amount: 300000, note: 'naqd' } });
  assert.equal(ok.status, 200);
  const r = (await t.call('GET', '/api/billing/students', { token: admin })).data.rows.find((x) => x.full_name === 'Jadval Bola');
  assert.equal(r.last_payment.amount, 300000);
  const m = (await t.call('GET', '/api/billing/month', { token: admin })).data;
  assert.equal(m.collected, 300000);
  assert.equal((await t.call('GET', '/api/billing/students', { token: s1.token })).status, 403);
  const me = await t.call('GET', '/api/student/me', { token: s1.token });
  assert.ok(!JSON.stringify(me.data).includes('300000'));
});
