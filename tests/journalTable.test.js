const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const H = require('./helpers');
const { countMarks, attPct } = require('../lib/attendance');
let t, admin, s1, s2, s3, tch;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data.user.id;
  s1 = await reg('Jadval Bir', '1-guruh'); s2 = await reg('Jadval Ikki', '1-guruh'); s3 = await reg('Begona', '2-guruh');
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Jadval Ustoz', password: 'pass12345', phone: '90 444 55 77', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '904445577', password: 'pass12345' } })).data.token;
});
after(async () => { await t.teardown(); });
const mark = (student_id, date, status, x) => t.call('PUT', '/api/journal/mark', { token: admin, body: { student_id, date, status, ...x } });
const table = (q, token = tch) => t.call('GET', `/api/journal/table?${new URLSearchParams(q)}`, { token });

test('foiz qoidasi: kechikdi — kelgan, sababli — hisobga kirmaydi, dars yo\'q — foiz yo\'q', () => {
  const p = (...l) => attPct(countMarks(l.map((status) => ({ status }))));
  assert.equal(p(), null); assert.equal(p('excused', 'excused'), null);
  assert.equal(p('present', 'late', 'excused'), 100); assert.equal(p('absent', 'excused'), 0);
  assert.equal(p('present', 'present', 'absent', 'excused'), 67);
});

test("jadval: hafta va oy ustunlari, belgilar, jadvaldan tashqari kun, begona guruh yopiq", async () => {
  await mark(s1, '2026-10-05', 'present'); await mark(s1, '2026-10-06', 'late', { late_min: 15 });
  await mark(s2, '2026-10-05', 'absent'); await mark(s2, '2026-10-06', 'excused', { reason: 'Kasal' });
  await mark(s2, '2026-10-20', 'present'); await mark(s3, '2026-10-05', 'present');
  let r = (await table({ group: '1-guruh', mode: 'week', date: '2026-10-07' })).data;
  assert.equal(r.from, '2026-10-05'); assert.equal(r.to, '2026-10-11'); assert.equal(r.month, '2026-10');
  assert.deepEqual(r.dates, ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10']); assert.deepEqual(r.extra, []); assert.deepEqual(r.lesson_days, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(r.students.map((s) => s.full_name), ['Jadval Bir', 'Jadval Ikki']);
  assert.deepEqual(r.m[s1], [['2026-10-05', 'p'], ['2026-10-06', 'l', { late_min: 15 }]]);
  // haftalik ko'rinishda ham butun oy belgilari keladi (oylik foiz telefonda hisoblanadi)
  assert.deepEqual(r.m[s2].map((x) => x[0]), ['2026-10-05', '2026-10-06', '2026-10-20']); assert.equal(r.m[s2][1][2].reason, 'Kasal'); assert.equal(r.m[s3], undefined);
  // yakshanba: dars kuni emas, lekin belgilansa ustun paydo bo'ladi
  await mark(s1, '2026-10-11', 'present');
  r = (await table({ mode: 'week', date: '2026-10-07' })).data; assert.ok(r.dates.includes('2026-10-11')); assert.deepEqual(r.extra, ['2026-10-11']);
  r = (await table({ mode: 'month', date: '2026-10-07' })).data;
  assert.equal(r.from, '2026-10-01'); assert.equal(r.to, '2026-10-31'); assert.equal(r.dates.length, 28); // 27 dars kuni + 1 yakshanba
  // oy chegarasidagi hafta; fevral oxiri
  r = (await table({ mode: 'week', date: '2026-10-01' })).data; assert.equal(r.from, '2026-09-28'); assert.equal(r.to, '2026-10-04');
  r = (await table({ mode: 'month', date: '2028-02-10' })).data; assert.equal(r.to, '2028-02-29');
  // sana noto'g'ri — bugun; begona guruh — 403; o'quvchi umuman kira olmaydi
  r = (await table({ date: 'xx' })).data; assert.equal(r.date, r.today);
  assert.equal((await table({ group: '2-guruh' })).status, 403); assert.equal((await table({ group: '2-guruh' }, admin)).status, 200);
  const stu = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Jadval Bir', group_name: '1-guruh', password: 'pass1234' } })).data.token;
  assert.equal((await table({}, stu || 'x')).status === 200, false);
});

test('oylik kitob foizi va Excel fayl', async () => {
  const BookScore = require('../models/BookScore');
  await BookScore.create({ user: s1, level: 'A1', unit: 1, day: 1, date: '2026-10-06', total: 10, correct: 9, pct: 90 }, { user: s1, level: 'A1', unit: 1, day: 2, date: '2026-10-08', total: 10, correct: 6, pct: 60 }, { user: s1, level: 'A1', unit: 1, day: 3, date: '2026-09-08', total: 10, correct: 0, pct: 0 });
  const r = (await table({ mode: 'month', date: '2026-10-07' })).data;
  assert.equal(r.students[0].book_month, 75); assert.equal(r.students[1].book_month, null); assert.equal(r.students[0].book.day, 2);
  const x = await fetch(`${t.base}/api/journal/table.xlsx?group=1-guruh&date=2026-10-07`, { headers: { Authorization: `Bearer ${tch}` } });
  assert.equal(x.status, 200);
  const buf = Buffer.from(await x.arrayBuffer()); assert.equal(buf.toString('latin1', 0, 2), 'PK');
  const n = buf.indexOf('xl/worksheets/sheet1.xml'), h = n - 30, size = buf.readUInt32LE(h + 18);
  const xml = zlib.inflateRawSync(buf.subarray(n + 24, n + 24 + size)).toString('utf8');
  for (const s of ['Jadval Bir', '05.10', 'K 15', 'Davomat %', '<v>75</v>', 'xSplit="2"']) assert.ok(xml.includes(s), s);
  assert.equal((await fetch(`${t.base}/api/journal/table.xlsx?group=2-guruh`, { headers: { Authorization: `Bearer ${tch}` } })).status, 403);
});

test("bir xil belgi qayta yuborilsa ota-onaga ikkinchi xabar ketmaydi; o'zgarsa ketadi", async () => {
  const Event = require('../models/Event'), Log = require('../models/JournalLog'), d = '2026-10-14', key = `att:${s1}:${d}`;
  const read = () => Event.updateOne({ key }, { $set: { read_by: [s1] } }), n = async () => (await Event.findOne({ key }).lean()).read_by.length, logs = () => Log.countDocuments({ student: s1, date: d });
  assert.equal((await mark(s1, d, 'late', { late_min: 10 })).data.same, undefined); await read(); const l0 = await logs();
  assert.equal((await mark(s1, d, 'late', { late_min: 10 })).data.same, true); assert.equal(await n(), 1); assert.equal(await logs(), l0);
  assert.equal((await mark(s1, d, 'late', { late_min: 15 })).data.same, undefined); assert.equal(await n(), 0); await read();
  await mark(s1, d, 'excused'); assert.equal(await n(), 0); await read();
  assert.equal((await mark(s1, d, 'excused')).data.same, true); assert.equal((await mark(s1, d, 'excused', { reason: 'Kasal' })).data.same, undefined);
  // xabari yo'q belgi (masalan onlayn darsdan avtomatik qo'yilgan) tasdiqlansa — xabar ketadi
  await require('../models/Attendance').create({ user: s2, date: d, status: 'present' });
  assert.equal((await mark(s2, d, 'present')).data.same, undefined); assert.ok(await Event.exists({ key: `att:${s2}:${d}` }));
});
