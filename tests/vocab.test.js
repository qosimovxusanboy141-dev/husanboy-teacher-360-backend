const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const VocabScore = require('../models/VocabScore');
const Honor = require('../models/Honor');
const HN = require('../lib/honors');
const D = require('../lib/dayStatus');
let t, admin, a, b, U;
const login = async (n) => (await t.call('POST', '/api/auth/login', { body: { full_name: n, password: 'pass1234' } })).data.token;
before(async () => {
  t = await H.setup(); admin = await t.makeAdmin();
  await t.makeStudent('Lola Nazarova'); await t.makeStudent('Bobur Aliyev');
  U = Object.fromEntries((await H.User.find({ role: 'student' }).lean()).map((u) => [u.full_name.split(' ')[0], u]));
  a = await login('Lola Nazarova'); b = await login('Bobur Aliyev');
});
after(async () => { await t.teardown(); });

test("lug'at natijasi saqlanadi (birinchisi), kun natijasi bilan ham keladi, ustozga ko'rinadi, lentaga chiqadi", async () => {
  assert.equal((await t.call('POST', '/api/student/vocab-score', { token: a, body: { day: 5, pct: 96, words: 25 } })).status, 200);
  await t.call('POST', '/api/student/vocab-score', { token: a, body: { day: 5, pct: 40, words: 25 } });
  assert.equal((await VocabScore.findOne({ user: U.Lola._id, day: 5 })).pct, 96);
  assert.equal((await t.call('POST', '/api/student/vocab-score', { token: a, body: { day: 5, pct: 140 } })).status, 400);
  await t.call('POST', '/api/student/day-score', { token: b, body: { day: 3, score: 80, vocab: 88, vocab_n: 25 } });
  assert.equal((await VocabScore.findOne({ user: U.Bobur._id, day: 3 })).pct, 88);
  const ev = await require('../models/Event').findOne({ type: 'lesson_done', student: U.Bobur._id }).lean();
  assert.match(ev.body, /Lug'at testi: 88%/);
  const st = await t.call('GET', '/api/staff/students', { token: admin });
  const lola = st.data.students.find((s) => s.full_name === 'Lola Nazarova');
  assert.equal(lola.today_vocab, 96);
  const c = await t.call('GET', '/api/feed/candidates', { token: a });
  const vi = c.data.items.find((x) => x.kind === 'vocab' && x.value === 96 && x.sub === "25 ta yangi so'z");
  assert.ok(vi); assert.deepEqual(vi.stats.slice(0, 2), [{ label: 'Natija', value: '96%' }, { label: "So'zlar", value: '25' }]);
  const cb = await t.call('GET', '/api/feed/candidates', { token: b });
  const dr = cb.data.items.find((x) => x.kind === 'day_result');
  assert.ok(dr.stats.some((s) => s.label === "Lug'at testi" && s.value === '88%'));
  const sh = await t.call('POST', '/api/feed/share', { token: b, body: { key: dr.key } });
  assert.equal(sh.data.item.stats[0].label, 'Kun balli');
});

test("Lug'at qahramoni va Lug'at seriyasi", async () => {
  await VocabScore.deleteMany({});
  const d = '2026-11-10';
  const at = (date, hh) => new Date(HN.bnd(date).getTime() - (21 - hh) * 3600e3);
  for (let i = 0; i < 3; i++) {
    const dd = D.addDays(d, -i);
    await VocabScore.collection.insertOne({ user: U.Lola._id, date: dd, day: 50 - i, pct: 100, words: 25, createdAt: at(dd, 12) });
    await VocabScore.collection.insertOne({ user: U.Bobur._id, date: dd, day: 50 - i, pct: 100, words: 10, createdAt: at(dd, 9) });
  }
  await HN.computeDaily(d);
  const h = await Honor.findOne({ kind: 'vocab_hero', period: d }).lean();
  assert.equal(h.user_name, 'Lola Nazarova'); // teng foiz — ko'proq so'z
  assert.equal(h.note, "25 so'z");
  const s = await Honor.findOne({ kind: 'vocab_streak', period: d }).lean();
  assert.equal(s.value, 3);
  const cur = await HN.current(new Date(HN.bnd(d).getTime() + 1000));
  assert.equal(cur[0].kind, 'vocab_hero');
});
