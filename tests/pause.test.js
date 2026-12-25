const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const H = require('./helpers');
const D = require('../lib/dayStatus');
const P = require('../lib/pause');
const { User } = H;
const Attendance = require('../models/Attendance');
const Event = require('../models/Event');
const today = D.tashkentNow().date, day = (n) => D.addDays(today, n);
let t, admin, adm2, tch, par, n = 0;

before(async () => {
  t = await H.setup();
  admin = await t.makeAdmin();
  await require('../lib/groups').listGroups();
  await require('../models/Group').updateMany({}, { $set: { lesson_days: [1, 2, 3, 4, 5, 6, 7] } }); // har kuni dars: hisob sanaga bog'liq bo'lmasin
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Muz Ustoz', password: 'pass12345', phone: '90 444 55 88', groups: ['1-guruh'] } });
  tch = (await t.call('POST', '/api/auth/login', { body: { phone: '904445588', password: 'pass12345' } })).data.token;
  const a = await t.call('POST', '/api/staff/administrators', { token: admin, body: { full_name: 'Muz Administrator', password: 'pass12345', phone: '90 444 55 89' } });
  assert.equal(a.status, 201);
  adm2 = await t.withPin((await t.call('POST', '/api/auth/login', { body: { phone: '904445589', password: 'pass12345' } })).data.token);
});
after(async () => { await t.teardown(); });

async function parent(child, phone) { const code = (await t.call('POST', `/api/staff/students/${child}/parent-code`, { token: admin })).data.code; return (await t.call('POST', '/api/auth/parent-register', { body: { phone, code, password: 'ota123456' } })).data.token; }
/** Yangi o'quvchi, to'lovi `left` kunga (bugun ham) yetadi */
async function kid({ left = 20, group = '1-guruh', name } = {}) {
  const s = await t.makeStudent(name || `Muz Bola ${++n}`, 'pass1234', group), id = s.user.id;
  const r = await t.call('POST', `/api/billing/students/${id}/pay`, { token: admin, body: { start: day(left - 30), days: 30, amount: 300000 } });
  assert.equal(r.status, 200); assert.equal(r.data.row.paid_until, day(left - 1));
  return { id, token: s.token, name: s.user.full_name };
}
const act = (id, what, body = {}, token = admin) => t.call('POST', `/api/pause/${id}/${what}`, { token, body });
const freeze = (id, from = today, until = null, reason = 'Safarda', token = admin) => act(id, 'freeze', { from, until, reason }, token);
const mark = (student_id, date, status, token = tch, x = {}) => t.call('PUT', '/api/journal/mark', { token, body: { student_id, date, status, ...x } });
const db = (id) => User.findById(id).lean();
const end = (u) => D.tashkentNow(new Date(u.subscription_end_date)).date;
/** Muzlatish boshini orqaga suradi: "vaqt o'tdi" */
const ago = (id, days, x = {}) => User.updateOne({ _id: id }, { $set: { 'pause.from': day(-days), ...x } });
const opens = async (s) => (await t.call('GET', '/api/student/course', { token: s.token })).status;
const table = (q = {}, token = tch) => t.call('GET', `/api/journal/table?${new URLSearchParams({ group: '1-guruh', mode: 'week', ...q })}`, { token });
const last = (type, id) => Event.findOne({ type, student: id }).sort({ _id: -1 }).lean();

test('huquq: faqat rahbar muzlatadi', async () => {
  const s = await kid();
  for (const tk of [tch, adm2, s.token]) {
    assert.equal((await freeze(s.id, today, null, 'Kasal', tk)).status, 403);
    assert.equal((await t.call('GET', '/api/pause', { token: tk })).status, 403);
    assert.equal((await act(s.id, 'archive', { reason: "Ko'chib ketdi" }, tk)).status, 403);
  }
  assert.equal((await t.call('GET', '/api/pause')).status, 401);
  assert.equal((await freeze('aaaaaaaaaaaaaaaaaaaaaaaa')).status, 404); // yo'q hisob
  assert.equal((await freeze('x')).status, 404);
  assert.equal((await db(s.id)).status, 'active');
});

test("tekshiruvlar: sabab, 7 kun, orqaga 14 kun, kelgan kuni, juda uzoq sana", async () => {
  const s = await kid();
  assert.match((await freeze(s.id, today, null, ' ')).data.message, /Sabab/);
  assert.match((await freeze(s.id, 'xx')).data.message, /Qaysi kundan/);
  assert.match((await freeze(s.id, today, day(6))).data.message, /kamida 7 kun/);
  assert.match((await freeze(s.id, day(-15))).data.message, /14 kun orqaga/);
  assert.match((await freeze(s.id, day(61))).data.message, /60 kundan keyin/);
  assert.match((await freeze(s.id, today, day(181))).data.message, /180 kundan uzoq/);
  assert.match((await freeze(s.id, today, '2026-13-45')).data.message, /noto'g'ri/);
  await mark(s.id, day(-1), 'present');
  assert.match((await freeze(s.id, day(-1))).data.message, /darsga kelgan/);
  const i = (await t.call('GET', `/api/pause/${s.id}`, { token: admin })).data;
  assert.equal(i.last_came, day(-1)); assert.equal(i.min_from, today); assert.equal(i.paid_until, day(19)); assert.equal(i.pause, null);
  assert.equal((await db(s.id)).pause, null);
});

test("muzlatilgan: darslar yopiq, ro'yxat va hisobotlardan chiqadi, joyi turadi; ko'rinish har kimga mos", async () => {
  const s = await kid({ left: 18 }), o = await kid();
  par = await parent(s.id, '937778890'); assert.ok(par);
  const before2 = (await t.call('GET', '/api/admin/groups', { token: admin })).data.groups.find((g) => g.name === '1-guruh');
  assert.equal(await opens(s), 200);
  const r = await freeze(s.id, today, null, 'Kasal');
  assert.equal(r.status, 200); assert.equal(r.data.status, 'frozen'); assert.match(r.data.message, /18 kun saqlanadi/); assert.equal(r.data.pause.left, 18); assert.equal(r.data.pause.until, null); assert.equal(r.data.pause.end_after, null);
  // o'quvchi: darslar yopiq, ko'rish mumkin, yuborish mumkin emas
  const c = await t.call('GET', '/api/student/course', { token: s.token });
  assert.equal(c.status, 403); assert.equal(c.data.paused, 'frozen'); assert.equal(c.data.blocked, true); assert.match(c.data.message, /vaqtincha to'xtatilgan/);
  const me = (await t.call('GET', '/api/student/me', { token: s.token })).data.user;
  assert.equal(me.status, 'blocked'); assert.equal(me.paused, 'frozen'); assert.equal(me.pause.left, 18); assert.equal(me.pause.reason, 'Kasal'); assert.equal(me.subscription.state, 'blocked'); assert.equal(me.stopped.day, 1); assert.equal(typeof me.stopped.points, 'number');
  assert.equal((await t.call('GET', '/api/student/progress', { token: s.token })).status, 200);
  assert.equal((await t.call('PUT', '/api/student/course', { token: s.token, body: { state: {} } })).status, 403);
  assert.equal((await t.call('POST', '/api/student/vocab-score', { token: s.token, body: {} })).data.paused, 'frozen');
  assert.notEqual((await t.call('POST', '/api/auth/change-password', { token: s.token, body: {} })).data.paused, 'frozen'); // hisob sozlamalari ishlaydi
  // ustoz: eski jurnalda yo'q, jadvalda pastki bo'limda, to'lovsiz
  assert.ok(!(await t.call('GET', '/api/journal?group=1-guruh', { token: tch })).data.students.some((x) => x.id === s.id));
  const T = (await table()).data;
  assert.ok(!T.students.some((x) => x.id === s.id)); const f = T.frozen.find((x) => x.id === s.id);
  assert.equal(f.pause.from, today); assert.equal(f.pause.reason, 'Kasal'); assert.equal('left' in f.pause, false); assert.deepEqual(T.fz[s.id], [[today, null]]); assert.equal(T.fz[o.id], undefined);
  const my0 = (await t.call('GET', '/api/staff/students', { token: tch })).data, my = my0.frozen.find((x) => x.id === s.id); assert.ok(!my0.students.some((x) => x.id === s.id)); assert.ok(my0.students.some((x) => x.id === o.id));
  assert.equal(my.pause.kind, 'frozen'); assert.equal('left' in my.pause, false); assert.equal(my.app_open, false);
  // reyting, status, guruh
  assert.ok(!(await t.call('GET', '/api/student/leaderboard', { token: o.token })).data.leaderboard.some((x) => String(x.id || x._id) === s.id));
  const g = (await t.call('GET', '/api/admin/groups', { token: admin })).data.groups.find((x) => x.name === '1-guruh');
  assert.equal(g.students, before2.students); assert.equal(g.frozen, before2.frozen + 1);
  assert.ok(!(await t.call('GET', '/api/class/roster', { token: admin })).data.students.some((x) => x.id === s.id)); assert.ok(!(await t.call('GET', '/api/class/roster', { token: o.token })).data.students.some((x) => x.id === s.id));
  // to'lovlar: eski ilova biladigan holat + yangi maydon, sonlarga kirmaydi
  const B = (await t.call('GET', '/api/billing/students', { token: adm2 })).data, row = B.rows.find((x) => x.id === s.id);
  assert.ok(['paid', 'soon', 'extended', 'late', 'blocked'].includes(row.status)); assert.equal(row.paused, 'frozen'); assert.equal(row.pause.left, 18); assert.equal(B.summary.frozen, 1);
  // ota-ona: to'lov so'ralmaydi, saqlangan kun ko'rinadi
  const kidP = (await t.call('GET', '/api/parent/children', { token: par })).data.children[0]; assert.equal(kidP.pause.left, 18);
  const pp = (await t.call('GET', '/api/parent/payments', { token: par })).data.children[0]; assert.equal(pp.state, 'paid'); assert.equal(pp.pause.kind, 'frozen'); assert.equal(pp.pause.left, 18);
  const pa = (await t.call('GET', `/api/parent/attendance?child=${s.id}`, { token: par })).data; assert.deepEqual(pa.frozen, [[today, null]]); assert.equal(pa.pause.kind, 'frozen');
  // xabarlar: ota-onaga to'lov bilan, ustozga to'lovsiz
  const evP = (await t.call('GET', '/api/events', { token: par })).data.events.find((e) => e.type === 'freeze'); assert.match(evP.body, /To'langan 18 kun saqlanadi/);
  const evT = (await t.call('GET', '/api/events', { token: tch })).data.events.filter((e) => e.type === 'freeze' && e.title.includes(s.name)); assert.equal(evT.length, 1); assert.doesNotMatch(evT[0].body, /kun saqlanadi/);
  // rahbar ro'yxati
  const L = (await t.call('GET', '/api/pause', { token: admin })).data; const l = L.frozen.find((x) => x.id === s.id);
  assert.equal(l.left, 18); assert.equal(l.ask, false); assert.equal(l.long, false); assert.equal(L.archived.length, 0);
});

test('qaytdi: 7 kun va undan ko\'p bo\'lsa muddat suriladi, seriya uzilmaydi; ikki marta bosilsa bir marta', async () => {
  const s = await kid({ left: 18 });
  await freeze(s.id); await ago(s.id, 10, { extension_until: new Date(Date.now() + 20 * 864e5), streak: 5, last_study_date: day(-11) });
  const u0 = await db(s.id);
  const rs = await Promise.all([act(s.id, 'back'), act(s.id, 'back'), act(s.id, 'back')]);
  assert.ok(rs.some((r) => r.status === 200)); assert.ok(rs.every((r) => [200, 409].includes(r.status)));
  const u = await db(s.id);
  assert.equal(u.status, 'active'); assert.equal(u.pause, null); assert.equal(end(u), day(17 + 10)); assert.equal(+u.extension_until - +u0.extension_until, 10 * 864e5);
  assert.equal(u.freezes.length, 1); assert.deepEqual([u.freezes[0].start, u.freezes[0].end, u.freezes[0].days, u.freezes[0].counted, u.freezes[0].how], [day(-10), today, 10, true, 'head']);
  assert.equal(u.streak, 5); assert.equal(u.last_study_date, day(-1)); // bugun o'qisa seriya davom etadi
  assert.equal(await opens(s), 200);
  assert.deepEqual(P.ranges(u), [[day(-10), today]]); assert.equal(P.excusedDates(u).length, 10); assert.ok(!P.excusedDates(u).includes(today));
  const me = (await t.call('GET', '/api/student/me', { token: s.token })).data.user; assert.deepEqual(me.last_pause, { from: day(-10), to: today }); assert.equal(me.paused, undefined); assert.equal(me.status, 'active');
  assert.match((await mark(s.id, day(-3), 'absent')).data.message, /muzlatilgan edi/); // o'sha kunlarga belgi qo'yilmaydi
  assert.equal((await act(s.id, 'back')).status, 409);
});

test("7 kundan erta qaytsa: muddat surilmaydi, o'sha dars kunlari «Sababli»", async () => {
  const s = await kid({ left: 12 }); await freeze(s.id, today, null, 'Kasal'); await ago(s.id, 4);
  const r = await act(s.id, 'back'); assert.equal(r.status, 200);
  const u = await db(s.id); assert.equal(end(u), day(11)); assert.equal(u.freezes[0].counted, false);
  const a = await Attendance.find({ user: s.id }).sort({ date: 1 }).lean();
  assert.deepEqual(a.map((x) => [x.date, x.status, x.reason]), [-4, -3, -2, -1].map((k) => [day(k), 'excused', 'Kasal']));
  assert.match((await last('freeze', s.id)).title, /davom etadi/);
  assert.ok((await Event.find({ student: s.id, type: 'freeze' }).lean()).some((e) => /7 kundan erta/.test(e.body)));
});

test("to'lov muddati o'tganida muzlatilgan bo'lsa: qaytganda qolgan muhlat davom etadi, rahbarga aniq aytiladi", async () => {
  const S = require('../lib/subscription'), dm = (n) => P.fmt(day(n)), eod = (n) => S.endOfLocalDay(day(n));
  const list = async (id, k = 'frozen') => (await t.call('GET', '/api/pause', { token: admin })).data[k].find((r) => r.id === id);
  // muddat 2 kun oldin tugagan, 5 kunlik vaqt ichida: shu holatda muzlatish oynasi
  const a = await kid(); await User.updateOne({ _id: a.id }, { $set: { subscription_end_date: eod(-2) } });
  const w = (await t.call('GET', `/api/pause/${a.id}`, { token: admin })).data; assert.equal(w.paid_until, day(-2)); assert.equal(w.open_until, day(3));
  assert.match((await freeze(a.id)).data.message, /To'langan kuni qolmagan/);
  await ago(a.id, 10, { subscription_end_date: eod(-12) }); // 10 kun o'tdi
  let r = await list(a.id); assert.equal(r.left, 0); assert.equal(r.open_to, day(3));
  assert.equal((await act(a.id, 'back')).data.message, `Darslar ochildi. To'lov muddati o'tgan, darslar ${dm(3)} gacha ochiq.`); assert.equal(await opens(a), 200);
  // rahbar bergan muhlat ham suriladi
  const b = await kid(); await freeze(b.id); await ago(b.id, 10, { subscription_end_date: eod(-12), extension_until: eod(-5) });
  assert.equal((await list(b.id)).open_to, day(10)); assert.match((await act(b.id, 'back')).data.message, new RegExp(`${dm(10)} gacha ochiq`)); assert.equal(await opens(b), 200);
  // muhlat ham qolmagan: to'lov kerak
  const c = await kid(); await freeze(c.id); await ago(c.id, 10, { subscription_end_date: eod(-30) }); await act(c.id, 'archive', { reason: "Ko'chib ketdi" });
  assert.equal((await list(c.id, 'archived')).open_to, day(-15)); assert.equal((await act(c.id, 'restore')).data.message, "Qaytarildi. Darslar ochilishi uchun to'lov kiriting."); assert.equal(await opens(c), 403);
  const d = await kid({ left: 9 }); await freeze(d.id); assert.equal((await act(d.id, 'back')).data.message, `Darslar ochildi. To'lov ${dm(8)} gacha.`);
});

test("sanasi kelganda o'zi ochiladi; bir kun oldin bitta eslatma", async () => {
  const s = await kid({ left: 18 });
  const r = await freeze(s.id, today, day(8), "Ta'til"); assert.equal(r.data.pause.end_after, day(17 + 8));
  await P.sync({ force: true, now: { date: day(7), hour: 7 } }); assert.equal(await Event.countDocuments({ key: new RegExp(`^pause:back:${s.id}`) }), 0); // tunda emas
  for (let i = 0; i < 2; i++) await P.sync({ force: true, now: { date: day(7), hour: 10 } });
  const ev = await Event.find({ key: new RegExp(`^pause:back:${s.id}`) }).lean(); assert.equal(ev.length, 2); // ota-ona va rahbarga, ustoz va o'quvchiga
  assert.ok(ev.some((e) => /Saqlangan 18 kun/.test(e.body))); assert.ok(ev.some((e) => !/kun .*yetadi/.test(e.body)));
  assert.equal((await db(s.id)).status, 'frozen');
  await P.sync({ force: true, now: { date: day(8), hour: 0 } });
  const u = await db(s.id); assert.equal(u.status, 'active'); assert.equal(end(u), day(25)); assert.equal(u.freezes[0].how, 'date'); assert.equal(u.freezes[0].days, 8);
});

test("server bir necha kun ishlamay qolsa ham qaytish kuni bo'yicha hisoblanadi", async () => {
  const s = await kid({ left: 18 }); await freeze(s.id, today, day(8)); await P.sync({ force: true, now: { date: day(12), hour: 9 } });
  const u = await db(s.id); assert.equal(end(u), day(25)); assert.equal(u.freezes[0].end, day(8));
});

test('rejadagi muzlatish: kuni kelguncha ochiq; bekor qilish; darsga kelsa boshlanmaydi', async () => {
  const s = await kid();
  assert.equal((await freeze(s.id, day(3), day(13))).data.status, 'active');
  assert.equal(await opens(s), 200); let me = (await t.call('GET', '/api/student/me', { token: s.token })).data.user; assert.equal(me.pause.kind, 'planned'); assert.equal(me.paused, undefined);
  let T = (await table()).data; assert.ok(T.students.some((x) => x.id === s.id));
  assert.match((await act(s.id, 'back')).data.message, /bekor qilindi/); assert.equal((await db(s.id)).pause, null); assert.equal(end(await db(s.id)), day(19));
  await freeze(s.id, day(3), day(13)); await P.sync({ force: true, now: { date: day(3), hour: 0 } }); assert.equal((await db(s.id)).status, 'frozen');
  await P.sync({ force: true, now: { date: day(13), hour: 0 } }); assert.equal(end(await db(s.id)), day(29));
  // rejada turganda sanani o'zgartirish
  const s2 = await kid(); await freeze(s2.id, day(3), day(13)); assert.equal((await freeze(s2.id, day(5), null)).status, 200); assert.equal((await db(s2.id)).pause.from, day(5)); assert.equal((await db(s2.id)).pause.until, null);
  // muzlatish kuni darsga kelgan
  const s3 = await kid(); await freeze(s3.id, day(1), null); await Attendance.create({ user: s3.id, date: day(1), status: 'present' });
  await P.sync({ force: true, now: { date: day(1), hour: 12 } }); const u = await db(s3.id); assert.equal(u.status, 'active'); assert.equal(u.pause, null); assert.match((await last('freeze', s3.id)).title, /boshlanmadi/);
});

test("orqadagi sana bilan: «Kelmadi»lar «Sababli» bo'ladi, keyin kelsa kun yo'qolmaydi", async () => {
  const s = await kid({ left: 15 }); for (const k of [-5, -4, -3]) await mark(s.id, day(k), k === -5 ? 'present' : 'absent');
  assert.equal((await freeze(s.id, day(-4), null, 'Kasal')).status, 200);
  const a = await Attendance.find({ user: s.id }).sort({ date: 1 }).lean(); assert.deepEqual(a.map((x) => x.status), ['present', 'excused', 'excused']); assert.equal(a[1].reason, 'Kasal');
  await ago(s.id, 4); await User.updateOne({ _id: s.id }, { $set: { 'pause.until': day(4) } });
  await P.sync({ force: true, now: { date: day(4), hour: 1 } }); assert.equal(end(await db(s.id)), day(14 + 8));
});

test("ustoz «Keldi» bossa ochiladi va rahbarga xabar boradi; adashgan bo'lsa qaytariladi", async () => {
  const s = await kid({ left: 18 }); await freeze(s.id, today, day(20), 'Safarda'); await ago(s.id, 9);
  assert.match((await mark(s.id, today, 'absent')).data.message, /muzlatilgan/); assert.equal((await mark(s.id, today, 'excused')).status, 409);
  assert.match((await mark(s.id, day(1), 'excused')).data.message, /muzlatilgan/);
  const r = await mark(s.id, today, 'late', tch, { late_min: 5 }); assert.equal(r.status, 200); assert.equal(r.data.resumed, true);
  let u = await db(s.id); assert.equal(u.status, 'active'); assert.equal(end(u), day(17 + 9)); assert.equal(u.freezes[0].how, 'journal'); assert.equal((await Attendance.findOne({ user: s.id, date: today })).status, 'late');
  const e = (await t.call('GET', '/api/events', { token: admin })).data.events.find((x) => x.type === 'freeze' && x.title.includes(s.name) && /darsga keldi/.test(x.body)); assert.ok(e); assert.ok(e.body.includes('gacha'));
  // qayta yuborilgan xuddi shu belgi (internet uzilgan) hech narsani o'zgartirmaydi
  assert.equal((await mark(s.id, today, 'late', tch, { late_min: 5 })).data.same, true); assert.equal(end(await db(s.id)), day(26));
  // adashgan: belgini olib tashlaydi
  const b = await mark(s.id, today, 'clear'); assert.equal(b.data.frozen, true);
  u = await db(s.id); assert.equal(u.status, 'frozen'); assert.equal(end(u), day(17)); assert.equal(u.pause.from, day(-9)); assert.equal(u.pause.until, day(20)); assert.equal(u.pause.reason, 'Safarda'); assert.equal(u.freezes.length, 0); assert.equal(await Attendance.countDocuments({ user: s.id }), 0);
  // adashib «Keldi», keyin «Kelmadi»: muzlatish tiklanadi, belgi yozilmaydi
  await mark(s.id, today, 'present'); const c = await mark(s.id, today, 'absent'); assert.equal(c.data.frozen, true); assert.equal((await db(s.id)).status, 'frozen'); assert.equal(await Attendance.countDocuments({ user: s.id }), 0);
  // shu orada to'lov kiritilgan bo'lsa muzlatish tiklanmaydi (pul hisobi buzilmasin)
  await mark(s.id, today, 'present'); await User.updateOne({ _id: s.id }, { $set: { 'payments.0.recorded_at': new Date(Date.now() - 3600e3) } });
  assert.equal((await t.call('POST', `/api/billing/students/${s.id}/pay`, { token: admin, body: { days: 30, amount: 300000 } })).status, 200);
  assert.equal((await mark(s.id, today, 'clear')).data.frozen, undefined); assert.equal((await db(s.id)).status, 'active');
});

test("oflayn «Keldi» kech yetib kelsa: o'sha kundan ochilgan bo'ladi; 7 kundan eskisi ustozga yopiq", async () => {
  const s = await kid({ left: 18 }); await freeze(s.id); await ago(s.id, 12);
  assert.equal((await mark(s.id, day(-8), 'present')).status, 403);
  assert.equal((await mark(s.id, day(-2), 'present')).data.resumed, true);
  const u = await db(s.id); assert.equal(u.freezes[0].end, day(-2)); assert.equal(end(u), day(17 + 10));
  // eski ilovadagi davomat yo'li ham shu qoida bilan
  const s2 = await kid({ left: 18 }); await freeze(s2.id); await ago(s2.id, 8);
  const old = await t.call('PUT', '/api/class/attendance', { token: tch, body: { student_id: s2.id, date: today, status: 'present' } });
  assert.equal(old.status, 200, JSON.stringify(old)); assert.equal((await db(s2.id)).status, 'active');
});

test('qaytishi noma\'lum: 14 kunda bir savol, «Hali yo\'q», 2 oydan keyin arxiv taklifi', async () => {
  const s = await kid(); await freeze(s.id); assert.equal((await db(s.id)).pause.ask_on, day(14));
  for (let i = 0; i < 3; i++) await P.sync({ force: true, now: { date: day(14), hour: 11 } });
  let q = await Event.find({ type: 'freeze_ask', student: s.id }).lean(); assert.equal(q.length, 1); assert.match(q[0].title, /qaytdimi\?/);
  await ago(s.id, 14, { 'pause.ask_on': today }); let L = (await t.call('GET', '/api/pause', { token: admin })).data.frozen; assert.equal(L[0].id, s.id); assert.equal(L[0].ask, true); assert.equal(L[0].days, 14);
  assert.equal((await act(s.id, 'keep')).status, 200); assert.equal((await db(s.id)).pause.ask_on, day(14)); L = (await t.call('GET', '/api/pause', { token: admin })).data.frozen; assert.equal(L.find((x) => x.id === s.id).ask, false);
  await ago(s.id, 61, { 'pause.ask_on': today }); L = (await t.call('GET', '/api/pause', { token: admin })).data.frozen; assert.equal(L.find((x) => x.id === s.id).long, true);
  // qaytish kuni keyin ma'lum bo'ldi
  const r = await freeze(s.id, null, day(5), 'Safarda'); assert.equal(r.status, 200); assert.equal(r.data.pause.until, day(5)); assert.equal((await db(s.id)).pause.ask_on, null); assert.equal((await db(s.id)).pause.from, day(-61));
  assert.equal((await act(s.id, 'keep')).status, 409);
});

test("to'lov: muzlatilganda kiritilmaydi, qarz yopiladi, oy hisobotida qarzdor bo'lmaydi", async () => {
  const s = await kid({ left: 10 }); await freeze(s.id);
  const pay = (what, body) => t.call('POST', `/api/billing/students/${s.id}/${what}`, { token: admin, body });
  assert.match((await pay('pay', { days: 30, amount: 1 })).data.message, /Qaytdi/); assert.equal((await pay('extend', { until: day(30), reason: 'xx' })).status, 409); assert.equal((await pay('fix-end', { end_date: day(40), reason: 'xx' })).status, 409);
  assert.equal(end(await db(s.id)), day(9));
  // to'lovni bekor qilish muzlatishni ochib yubormaydi
  const c = await pay('cancel'); assert.equal(c.status, 200); assert.equal((await db(s.id)).status, 'frozen');
  const m = (await t.call('GET', `/api/billing/month?m=${today.slice(0, 7)}`, { token: admin })).data; assert.ok(!m.rows.some((x) => x.id === s.id && ['unpaid', 'extended'].includes(x.state)));
  // to'lov bugun kiritilib, orqadagi sana bilan muzlatilib ochilgan: bekor qilinsa ham surilgan 8 kun yo'qolmaydi
  const s2 = await kid({ left: 10 }); await User.updateOne({ _id: s2.id }, { $set: { 'payments.0.recorded_at': new Date(Date.now() - 3600e3) } });
  await t.call('POST', `/api/billing/students/${s2.id}/pay`, { token: admin, body: { days: 30, amount: 300000 } }); assert.equal(end(await db(s2.id)), day(39));
  await freeze(s2.id, day(-8)); await act(s2.id, 'back'); assert.equal(end(await db(s2.id)), day(47)); assert.equal((await t.call('POST', `/api/billing/students/${s2.id}/cancel`, { token: admin, body: {} })).status, 200); assert.equal(end(await db(s2.id)), day(17));
  // eski ilovaning «Ochish» tugmasi: aniq javob
  assert.match((await t.call('POST', `/api/admin/students/${s.id}/unblock`, { token: admin, body: {} })).data.message, /muzlatilgan/);
});

test('hisobotlar: muzlatilgan kunlar dars kuni emas; ketma-ket kunlar uzilmaydi', async () => {
  const R = require('../lib/reports'), { streakOf } = require('../lib/honors');
  const s = await kid(); await freeze(s.id); await ago(s.id, 8); await act(s.id, 'back');
  const u = await User.findById(s.id).select('full_name group_name program').lean();
  const r = (await R.collect([u], day(-9), today)).get(s.id); assert.equal(r.lessonDays, 2); // 10 kundan 8 tasi muzlatilgan
  const set = new Set([day(-10), day(-9), today]);
  assert.equal(streakOf(set, today), 1); assert.equal(streakOf(set, today, [[day(-8), today]]), 3); assert.equal(streakOf(new Set(), today, [[day(-8), today]]), 0); assert.equal(streakOf(set, today, [[day(-300), null]]), 3);
  await freeze(s.id); // yana muzlatildi: kunlik hisobot ota-onaga bormaydi
  const x = await kid(); await parent(s.id, '937778891'); await parent(x.id, '937778892');
  await R.runReports({ now: { date: today, hour: 21, minute: 0 } });
  assert.equal(await Event.countDocuments({ student: s.id, type: /report/ }), 0); assert.ok((await Event.countDocuments({ student: x.id, type: /report/ })) >= 1);
});

test("ketma-ket kunlar: kurs sanasi '20261224' ko'rinishida; muzlatilgan kunlar uzmaydi", () => {
  const raw = (k) => day(k).replace(/-/g, '');
  assert.equal(P.streakOf({ n: 6, last: raw(0) }, {}), 6); assert.equal(P.streakOf({ n: 6, last: raw(-1) }, {}), 6); assert.equal(P.streakOf({ n: 6, last: raw(-2) }, {}), 0); assert.equal(P.streakOf({ n: 6, last: day(-1) }, {}), 6);
  const u = { status: 'active', freezes: [{ start: day(-9), end: today }] };
  assert.equal(P.streakOf({ n: 6, last: raw(-10) }, u), 6); assert.equal(P.streakOf({ n: 6, last: raw(-11) }, u), 0);
  assert.equal(P.streakOf({ n: 6, last: raw(-4) }, { status: 'frozen', pause: { from: day(-3), until: null }, freezes: [] }), 6);
  assert.equal(P.streakOf(null, u), 0); assert.equal(P.streakOf({ n: 3, last: '' }, u), 0);
});

test("topshiriq muddati muzlatilgan kunga tushsa talab qilinmaydi", async () => {
  const s = await kid(), o = await kid();
  const h = await t.call('POST', '/api/bookhw', { token: tch, body: { group: '1-guruh', level: 'A1', unit: 1, day: 2, ex_ids: ['g_form', 'h1'], title: 'Muz kitob', due: day(2) } }); assert.equal(h.status, 201, JSON.stringify(h.data));
  const T = await t.call('POST', '/api/tasks', { token: tch, body: { kind: 'written', group: '1-guruh', title: 'Muz vazifa', due_at: new Date(Date.now() + 2 * 864e5).toISOString() } });
  assert.equal(T.status, 201, JSON.stringify(T.data));
  const list = async () => (await t.call('GET', '/api/tasks', { token: tch })).data.tasks.find((x) => x.title === 'Muz vazifa');
  const before3 = await list(); await freeze(s.id, day(1), day(9)); const after3 = await list();
  const total = (x) => x.total ?? x.students ?? (x.counts && x.counts.total); assert.ok(total(before3) > 0, JSON.stringify(before3)); assert.equal(total(after3), total(before3) - 1);
  assert.ok(o.id); assert.ok(h);
});

test("arxiv: to'lov va natijalar saqlanadi, ro'yxatlardan chiqadi, istalgan payt qaytariladi", async () => {
  const s = await kid({ left: 21, name: 'Arxiv Bola' }); await mark(s.id, day(-1), 'present');
  const m0 = (await t.call('GET', `/api/billing/month?m=${today.slice(0, 7)}`, { token: admin })).data.collected;
  assert.equal((await act(s.id, 'archive', { reason: '' })).status, 400);
  const r = await act(s.id, 'archive', { reason: "Ko'chib ketdi" }); assert.equal(r.status, 200); assert.equal(r.data.pause.kind, 'archived'); assert.equal(r.data.pause.left, 21);
  assert.equal((await t.call('GET', `/api/billing/month?m=${today.slice(0, 7)}`, { token: admin })).data.collected, m0); // kassa o'zgarmadi
  assert.ok(!(await t.call('GET', '/api/admin/students', { token: admin })).data.students.some((x) => x.id === s.id)); assert.ok(!(await t.call('GET', '/api/billing/students', { token: admin })).data.rows.some((x) => x.id === s.id));
  assert.ok(!(await t.call('GET', '/api/class/roster', { token: admin })).data.students.some((x) => x.id === s.id)); const T = (await table()).data; assert.ok(![...T.students, ...T.frozen].some((x) => x.id === s.id));
  const A = (await t.call('GET', '/api/pause', { token: admin })).data.archived.find((x) => x.id === s.id); assert.equal(A.reason, "Ko'chib ketdi"); assert.equal(A.archived_on, today); assert.equal(A.left, 21);
  assert.equal(await opens(s), 403); assert.equal((await t.call('GET', '/api/student/me', { token: s.token })).data.user.paused, 'archived');
  assert.equal((await t.call('GET', `/api/admin/students/${s.id}`, { token: admin })).status, 200); assert.equal((await freeze(s.id)).status, 409); assert.equal((await act(s.id, 'back')).status, 409); assert.match((await mark(s.id, today, 'present')).data.message, /arxivda/);
  // Excel: shu oyda belgisi bor arxivdagi o'quvchi ro'yxatda qoladi
  if (day(-1).slice(0, 7) === today.slice(0, 7)) {
    const x = await fetch(`${t.base}/api/journal/table.xlsx?group=1-guruh&date=${today}`, { headers: { Authorization: `Bearer ${tch}` } }), buf = Buffer.from(await x.arrayBuffer());
    const k = buf.indexOf('xl/worksheets/sheet1.xml'), h = k - 30, size = buf.readUInt32LE(h + 18), at = k + buf.readUInt16LE(h + 26), xml = zlib.inflateRawSync(buf.subarray(at, at + size)).toString();
    assert.ok(xml.includes('Arxiv Bola (arxivda)')); assert.ok(xml.includes('(muzlatilgan)')); assert.ok(xml.includes('>M<'));
  }
  // qaytarish: 21 kun o'z joyida
  await ago(s.id, 40); const b = await act(s.id, 'restore'); assert.equal(b.status, 200); const u = await db(s.id); assert.equal(u.status, 'active'); assert.equal(end(u), day(20 + 40)); assert.equal(u.freezes[0].archived, true); assert.equal(await opens(s), 200);
  assert.equal((await act(s.id, 'restore')).status, 409);
});

test("muzlatilgandan arxivga: kunlar muzlatilgan kundan saqlanadi; butunlay o'chirishda hamma yozuv ketadi", async () => {
  const s = await kid({ left: 18 }); await freeze(s.id, today, null, 'Safarda'); await ago(s.id, 30);
  await act(s.id, 'archive', { reason: "Boshqa markazga o'tdi" }); let u = await db(s.id); assert.equal(u.pause.from, day(-30)); assert.equal(P.left(u, u.pause.from), 48);
  await require('../models/VocabScore').create({ user: s.id, day: 1, date: today, score: 5, total: 5 }).catch(() => {});
  assert.equal((await t.call('DELETE', `/api/admin/students/${s.id}`, { token: admin })).status, 200); assert.equal(await db(s.id), null); assert.equal(await require('../models/VocabScore').countDocuments({ user: s.id }), 0);
});

test("tarix: jurnal tarixi va rahbar jurnalida yozuv qoladi", async () => {
  const s = await kid(); await freeze(s.id, today, day(10), 'Imtihonlar'); await act(s.id, 'back');
  let L = []; // yozuv javobdan keyin, fonda tushadi
  for (let i = 0; i < 40 && L.length < 2; i++) { await new Promise((r) => setTimeout(r, 25)); L = (await t.call('GET', '/api/analytics/audit?kind=student', { token: admin })).data.log.filter((x) => x.target === s.name); }
  assert.ok(L.some((x) => /muzlatildi/.test(x.action) && /Imtihonlar/.test(x.note) && x.changes.some((c) => c.to === 'muzlatilgan'))); assert.ok(L.some((x) => /ochildi/.test(x.action)));
  const one = (await t.call('GET', `/api/admin/students/${s.id}/card`, { token: admin })).data; assert.ok(one.student); assert.deepEqual(one.pauses, []); // shu kuni ochildi: 0 kun
  const s2 = await kid(); await freeze(s2.id, today, null, 'Kasal'); await ago(s2.id, 9); await act(s2.id, 'back');
  assert.deepEqual((await t.call('GET', `/api/admin/students/${s2.id}/card`, { token: admin })).data.pauses, [{ start: day(-9), end: today, days: 9, reason: 'Kasal', counted: true, archived: false }]);
});
