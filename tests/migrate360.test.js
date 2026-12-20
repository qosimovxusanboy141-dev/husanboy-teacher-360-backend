const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mapOldDay, convertState, CV } = require('../lib/migrate360');
const { levelForCourseDay } = require('../lib/courseMerge');

test('eski kun -> yangi kun: daraja ichidagi nisbiy joy saqlanadi', () => {
  assert.equal(mapOldDay(1), 1);
  assert.equal(mapOldDay(90), 90);
  assert.equal(mapOldDay(91), 91);
  assert.equal(mapOldDay(174), 180);
  assert.equal(mapOldDay(175), 181);
  assert.equal(mapOldDay(264), 270);
  assert.equal(mapOldDay(265), 271);
  assert.equal(mapOldDay(372), 360);
  assert.equal(mapOldDay(400), 360);
  assert.equal(mapOldDay(0), 1);
  // daraja saqlanadi
  const lv = (d) => (d <= 90 ? 'beginner' : d <= 174 ? 'elementary' : d <= 264 ? 'pre-intermediate' : 'intermediate');
  for (let d = 1; d <= 372; d++) assert.equal(levelForCourseDay(mapOldDay(d)), lv(d), `eski kun ${d}`);
  // tartib buzilmaydi
  for (let d = 2; d <= 450; d++) assert.ok(mapOldDay(d) >= mapOldDay(d - 1));
});

test('holatni ko\'chirish: kunlar, ballar (old_), ism va sertifikat saqlanadi; eski bank tashlanadi', () => {
  const s = convertState({ u: 120, name: 'Ali', cert: { A1: { date: '2026-10-01' } }, pts: { d5: { date: '2026-10-01', p: 9 } }, bank: { x: 1 }, d: { 5: { c: 1 } } }, 125);
  assert.equal(s.cv, CV);
  assert.equal(s.u, 124);
  assert.equal(Object.keys(s.d).length, 124);
  assert.equal(s.d[0].c, 1);
  assert.equal(s.name, 'Ali');
  assert.deepEqual(s.cert, { A1: { date: '2026-10-01' } });
  assert.equal(s.pts.old_d5.p, 9);
  assert.equal(s.pts.d5, undefined);
  assert.equal(s.bank, undefined);
  assert.equal(convertState(null, 1).u, 0);
});
