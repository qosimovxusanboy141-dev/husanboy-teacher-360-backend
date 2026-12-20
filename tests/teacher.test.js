const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, User } = require('./helpers');

let t, admin, s1, s2;
before(async () => {
  t = await setup();
  admin = await t.makeAdmin();
  s1 = await t.makeStudent('Birinchi Bola', 'pass1234', '1-guruh');
  s2 = await t.makeStudent('Ikkinchi Bola', 'pass1234', '1-guruh');
});
after(async () => { await t.teardown(); });

test('bugungi mavzu paneli: kun, kitobdagi joy, grammatika va o\'quvchilar; o\'quvchi kira olmaydi', async () => {
  await User.updateOne({ _id: s2.user.id }, { current_day: 7 });
  const r = await t.call('GET', '/api/admin/today', { token: admin });
  assert.equal(r.status, 200);
  const g1 = r.data.groups.find((g) => g.day === 1);
  assert.equal(g1.students.length, 1);
  assert.equal(g1.level, 'beginner');
  assert.equal(g1.level_label, 'A1');
  assert.match(g1.book_ref.label, /unit/);
  assert.equal(g1.grammar.title, 'G01 · To be: am / is / are');
  const g7 = r.data.groups.find((g) => g.day === 7);
  assert.equal(g7.lesson_type, 'regular');
  assert.equal(r.data.levels.length, 4);
  assert.deepEqual(r.data.levels.map((l) => l.label), ['A1', 'A2', 'B1', 'B2']);
  assert.equal((await t.call('GET', '/api/admin/today', { token: s1.token })).status, 403);
});

