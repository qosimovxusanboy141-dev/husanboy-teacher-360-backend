const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
let t, admin, s1, s2, tch;
before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  const reg = async (n, g) => (await t.call('POST', '/api/auth/register', { body: { full_name: n, password: 'pass1234', group_name: g } })).data;
  s1 = await reg('Aziz Bir', '1-guruh'); s2 = await reg('Jasur Ikki', '2-guruh');
});
after(async () => { await t.teardown(); });

test('rahbar ustoz yaratadi; ustoz faqat o\'z guruhini ko\'radi va boshqaradi; admin sahifalariga kira olmaydi', async () => {
  assert.equal((await t.call('POST', '/api/staff/teachers', { token: s1.token, body: { full_name: 'X', password: 'pass12345' } })).status, 403);
  assert.equal((await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Kamola Ustoz', password: 'pass12345', groups: ['yo\'q-guruh'] } })).status, 400);
  const c = await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Kamola Ustoz', password: 'pass12345', phone: '90 555 44 33', groups: ['1-guruh'] } });
  assert.equal(c.status, 201);
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '905554433', password: 'pass12345' } })).data.token;
  assert.ok(tch);
  const l = await t.call('GET', '/api/staff/students', { token: tch });
  assert.deepEqual(l.data.students.map((x) => x.full_name), ['Aziz Bir']);
  assert.ok(!JSON.stringify(l.data).match(/amount|payments|monthly_fee/));
  assert.equal((await t.call('POST', `/api/staff/students/${s1.user.id}/set-day`, { token: tch, body: { day: 12 } })).status, 200);
  assert.equal((await t.call('POST', `/api/staff/students/${s2.user.id}/set-day`, { token: tch, body: { day: 12 } })).status, 403);
  assert.equal((await t.call('POST', `/api/staff/students/${s1.user.id}/set-day`, { token: tch, body: { day: 400 } })).status, 400);
  assert.equal((await t.call('GET', '/api/admin/students', { token: tch })).status, 403);
  // rahbar guruhlarni almashtiradi
  const list = await t.call('GET', '/api/staff/teachers', { token: admin });
  const id = list.data.teachers[0].id;
  assert.equal((await t.call('PATCH', `/api/staff/teachers/${id}`, { token: admin, body: { groups: ['1-guruh', '2-guruh'] } })).status, 200);
  assert.equal((await t.call('GET', '/api/staff/students', { token: tch })).data.students.length, 2);
});

test('ota-ona: kod bilan ro\'yxat, faqat o\'z farzandini ko\'radi, kod bir marta ishlaydi, ikkinchi farzand ulanadi', async () => {
  const c1 = (await t.call('POST', `/api/staff/students/${s1.user.id}/parent-code`, { token: admin })).data.code;
  assert.match(c1, /^\d{6}$/);
  assert.equal((await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 777 66 55', code: '000000', password: 'ota123456' } })).status, 400);
  const r = await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 777 66 55', code: c1, password: 'ota123456', full_name: 'Nodira Opa' } });
  assert.equal(r.status, 201);
  const p = r.data.token;
  assert.equal((await t.call('POST', '/api/auth/parent-register', { body: { phone: '93 111 00 00', code: c1, password: 'ota123456' } })).status, 400); // kod ishlatilgan
  await t.call('POST', '/api/student/day-score', { token: s1.token, body: { day: 3, score: 88 } });
  const ch = await t.call('GET', '/api/parent/children', { token: p });
  assert.equal(ch.status, 200);
  assert.deepEqual(ch.data.children.map((x) => [x.full_name, x.today_score]), [['Aziz Bir', 88]]);
  assert.equal(ch.data.children[0].week.length, 1);
  const c2 = (await t.call('POST', `/api/staff/students/${s2.user.id}/parent-code`, { token: admin })).data.code;
  assert.equal((await t.call('POST', '/api/parent/link', { token: p, body: { code: c2 } })).status, 200);
  assert.equal((await t.call('GET', '/api/parent/children', { token: p })).data.children.length, 2);
  // ota-ona boshqa joylarga kira olmaydi
  assert.equal((await t.call('GET', '/api/staff/students', { token: p })).status, 403);
  assert.equal((await t.call('GET', '/api/admin/students', { token: p })).status, 403);
  assert.equal((await t.call('GET', '/api/parent/children', { token: s1.token })).status, 403);
  // ota-ona telefon + parol bilan kiradi
  assert.equal((await t.call('POST', '/api/auth/login', { body: { phone: '+998937776655', password: 'ota123456' } })).data.user.role, 'parent');
});

test('ustoz: o\'z guruhi davomati va uy vazifasi; boshqa guruhga ruxsat yo\'q; ota-ona sinf bo\'limiga kira olmaydi', async () => {
  const tch2 = await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Dilnoza Ustoz', password: 'pass12345', groups: ['1-guruh'] } });
  assert.equal(tch2.status, 201);
  const tk = (await t.call('POST', '/api/auth/login', { body: { full_name: 'Dilnoza Ustoz', password: 'pass12345' } })).data.token;
  const date = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10); // Toshkent kuni
  assert.equal((await t.call('PUT', '/api/class/attendance', { token: tk, body: { student_id: s1.user.id, date, status: 'present' } })).status, 200);
  assert.equal((await t.call('PUT', '/api/class/attendance', { token: tk, body: { student_id: s2.user.id, date, status: 'present' } })).status, 403);
  const bulk = await t.call('POST', '/api/class/attendance/bulk', { token: tk, body: { marks: [{ student_id: s1.user.id, date, status: 'late' }, { student_id: s2.user.id, date, status: 'late' }] } });
  assert.equal(bulk.data.saved, 1);
  const att = await t.call('GET', '/api/class/attendance', { token: tk });
  assert.deepEqual(att.data.attendance.map((a) => [a.student_id, a.status]), [[s1.user.id, 'late']]);
  const me1 = (await t.call('GET', '/api/staff/students', { token: tk })).data.students.find((x) => String(x.id) === s1.user.id);
  assert.deepEqual(me1.attendance, { present: 1, total: 1, today: 'late', month: { present: 0, late: 1, absent: 0, excused: 0 } });
  assert.equal(me1.streak, 0);
  const now = Date.now();
  const hw = { title: 'Unit 1', starts_at: new Date(now).toISOString(), ends_at: new Date(now + 864e5).toISOString() };
  assert.equal((await t.call('POST', '/api/class/homework', { token: tk, body: { ...hw, group_name: '2-guruh' } })).status, 403);
  assert.equal((await t.call('POST', '/api/class/homework', { token: tk, body: { ...hw, group_name: '1-guruh' } })).status, 201);
  assert.equal((await t.call('GET', '/api/class/homework', { token: tk })).data.homeworks.length, 1);
  const pr = await t.call('POST', '/api/auth/login', { body: { phone: '937776655', password: 'ota123456' } });
  assert.equal((await t.call('GET', '/api/class/roster', { token: pr.data.token })).status, 403);
});

test('hisobni o\'chirish: parol bilan; ma\'lumotlari o\'chadi, ota-onadan ham olinadi; admin o\'chira olmaydi', async () => {
  const s = (await t.call('POST', '/api/auth/register', { body: { full_name: 'Ochiriladigan Bola', password: 'pass1234', group_name: '1-guruh' } })).data;
  await t.call('POST', '/api/student/day-score', { token: s.token, body: { day: 1, score: 70 } });
  const c = (await t.call('POST', `/api/staff/students/${s.user.id}/parent-code`, { token: admin })).data.code;
  const pr = await t.call('POST', '/api/auth/login', { body: { phone: '937776655', password: 'ota123456' } });
  await t.call('POST', '/api/parent/link', { token: pr.data.token, body: { code: c } });
  assert.equal((await t.call('POST', '/api/auth/delete-account', { token: s.token, body: { password: 'xato' } })).status, 400);
  assert.equal((await t.call('POST', '/api/auth/delete-account', { token: s.token, body: { password: 'pass1234' } })).status, 200);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { full_name: 'Ochiriladigan Bola', password: 'pass1234' } })).status, 401);
  const kids = (await t.call('GET', '/api/parent/children', { token: pr.data.token })).data.children;
  assert.ok(!kids.some((k) => k.full_name === 'Ochiriladigan Bola'));
  assert.equal((await t.call('POST', '/api/auth/delete-account', { token: admin, body: { password: 'adminpass123' } })).status, 400);
  for (const p of ['/privacy', '/delete-account']) {
    const r = await fetch(t.base + p);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /Husanboy Teacher/);
  }
});
