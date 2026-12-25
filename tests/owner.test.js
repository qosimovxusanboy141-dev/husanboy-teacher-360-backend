/** Bosh panel: mijoz ochish, joy, to'lov, muhlat va yopilish, kitob kodi, mustaqil o'quvchi, arizalar, eslatmalar */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const D = require('../lib/dayStatus');
const O = require('../lib/org');
const P = require('../lib/platform');
const B = require('../lib/orgBilling');
const Org = require('../models/Org');
const OrgPay = require('../models/OrgPay');
const AccessCode = require('../models/AccessCode');
const Event = require('../models/Event');
const { User } = H;
const today = D.tashkentNow().date, day = (n) => D.addDays(today, n);
let t, own, ownerId;
before(async () => { t = await H.setup(); own = await t.makeAdmin('Bosh Egasi'); await P.boot(); ownerId = (await User.findOne({ owner: true }).lean())._id; });
after(async () => { await t.teardown(); });

const api = (m, p, body, token = own) => t.call(m, `/api/owner${p}`, { token, body });
let nPhone = 0; const phone = () => `90${1110000 + ++nPhone}`;
async function center(x = {}) {
  const r = await api('POST', '/orgs', { kind: 'center', name: `Markaz ${++nPhone}`, head_name: 'Nihol Rahbar', phone: phone(), seats: 3, ...x });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const l = await t.call('POST', '/api/auth/login', { body: { login: String(r.data.login.uid), password: r.data.login.password } }); assert.equal(l.status, 200);
  const head = require('jsonwebtoken').sign({ id: l.data.user.id, pin: true }, process.env.JWT_SECRET, { expiresIn: '1h' }); // PIN bosqichi setupPin.test.js da sinaladi (bu yerda daqiqalik chegaraga urilmaslik uchun)
  await t.call('POST', '/api/admin/groups', { token: head, body: { name: 'Alpha' } });
  return { id: r.data.org.id, head, login: r.data.login, name: r.data.org.name, user: l.data.user };
}
const add = (c, name = 'Yangi Bola') => t.call('POST', '/api/staff/students/new', { token: c.head, body: { full_name: `${name} ${++nPhone}`, group: 'Alpha' } });
const setEnd = async (id, n) => { await Org.updateOne({ _id: id }, { $set: { paid_until: P.endOfLocalDay(day(n)) } }); P.forget(id); };

test('bosh panel faqat egasiga ochiq', async () => {
  const c = await center();
  assert.equal((await api('GET', '/home', undefined, c.head)).status, 403);
  const a2 = await t.makeAdmin('Ikkinchi Rahbar'); assert.equal((await api('GET', '/home', undefined, a2)).status, 403); // 1-markazda egasi emas
  await User.updateOne({ full_name: 'Nihol Rahbar' }, { $set: { owner: true } }); // boshqa markazda belgi qo'yilsa ham o'tmaydi
  await O.run(c.id, () => User.updateMany({}, { $set: { owner: true } })); assert.equal((await api('GET', '/home', undefined, c.head)).status, 403);
  const me = (await t.call('GET', '/api/auth/me', { token: own })).data.user; assert.equal(me.owner, true); assert.equal(me.org.kind, 'main'); assert.equal(me.org.sub, undefined);
});

test("mijoz ochiladi: rahbar kiradi, faqat o'z markazini ko'radi; joydan ortiq o'quvchi qo'shilmaydi", async () => {
  const c = await center({ name: 'Nihol', city: 'Andijon', seats: 2 });
  assert.equal(c.user.org.name, 'Nihol'); assert.deepEqual([c.user.org.sub.seats, c.user.org.sub.used, c.user.org.sub.trial, c.user.org.sub.days_left], [2, 0, true, 6]);
  assert.equal((await t.call('GET', '/api/admin/students', { token: c.head })).data.students.length, 0);
  assert.equal((await add(c)).status, 201); const s2 = await add(c); assert.equal(s2.status, 201);
  const full = await add(c); assert.equal(full.status, 409); assert.equal(full.data.seats_full, true); assert.match(full.data.message, /2 ta joydan 2 tasi band/);
  // muzlatilgan bola joy olmaydi; joy to'lganda rahbar qaytara olmaydi, ustoz «Keldi» bossa baribir ochiladi
  assert.equal((await t.call('POST', `/api/pause/${s2.data.id}/freeze`, { token: c.head, body: { from: today, until: null, reason: 'Safarda' } })).status, 200);
  assert.equal((await add(c)).status, 201);
  const back = await t.call('POST', `/api/pause/${s2.data.id}/back`, { token: c.head, body: {} }); assert.equal(back.status, 409); assert.equal(back.data.seats_full, true);
  assert.equal((await t.call('PUT', '/api/journal/mark', { token: c.head, body: { student_id: s2.data.id, date: today, status: 'present' } })).status, 200);
  const r = (await api('GET', `/orgs/${c.id}`)).data.org; assert.deepEqual([r.used, r.seats, r.over], [3, 2, 1]);
  // egasi faqat son ko'radi: bolalar ismi hech bir javobda yo'q
  for (const p of ['/home', '/orgs', `/orgs/${c.id}`, '/cash']) assert.doesNotMatch(JSON.stringify((await api('GET', p)).data), /Yangi Bola/);
  assert.equal((await api('POST', '/orgs', { kind: 'center', name: 'nihol', head_name: 'Boshqa Odam', phone: phone(), seats: 5 })).status, 409); // nomi band
  for (const bad of [{ kind: 'x' }, { name: '' }, { head_name: '' }, { phone: '12' }, { seats: 0 }]) assert.equal((await api('POST', '/orgs', { kind: 'center', name: 'Yangi nom', head_name: 'Ism Familiya', phone: phone(), seats: 5, ...bad })).status, 400);
});

test("to'lov: tarif, davr, joy qo'shish, bekor qilish, ikki marta bosish", async () => {
  const c = await center({ seats: 45, days: 0 }); // sinovsiz: to'lovgacha yopiq
  assert.equal((await t.call('GET', '/api/admin/students', { token: c.head })).status, 403);
  let q = (await api('POST', `/orgs/${c.id}/quote`, { seats: 45, days: 30 })).data; assert.deepEqual([q.price, q.amount, q.from, q.until], [15000, 675000, today, day(29)]);
  assert.equal((await api('POST', `/orgs/${c.id}/quote`, { seats: 80, days: 30 })).data.amount, 960000); // 51–200: 12 000
  assert.equal((await api('POST', `/orgs/${c.id}/quote`, { seats: 210, days: 30 })).data.amount, 2100000);
  const two = await Promise.all([1, 2].map(() => api('POST', `/orgs/${c.id}/pay`, { seats: 45, days: 30, method: 'cash' })));
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]); assert.equal(await OrgPay.countDocuments({ org: c.id }), 1);
  assert.equal((await t.call('GET', '/api/admin/students', { token: c.head })).status, 200);
  let k = (await api('GET', `/orgs/${c.id}`)).data; assert.deepEqual([k.org.state, k.org.paid_until, k.org.trial], ['open', day(29), false]);
  // davr o'rtasida +10 joy: faqat qolgan kunlar uchun, muddat o'zgarmaydi
  await setEnd(c.id, 14); q = (await api('POST', `/orgs/${c.id}/quote`, { mode: 'seats', seats: 10 })).data; assert.deepEqual([q.seats, q.days, q.amount, q.until], [55, 15, 60000, day(14)]); // 10 × 12 000 × 15/30
  assert.equal((await api('POST', `/orgs/${c.id}/pay`, { mode: 'seats', seats: 10, method: 'bank' })).status, 200);
  k = (await api('GET', `/orgs/${c.id}`)).data; assert.deepEqual([k.org.seats, k.org.paid_until], [55, day(14)]); assert.equal(k.pays[0].can_cancel, true); assert.equal(k.pays[1].can_cancel, false);
  assert.equal((await api('POST', `/orgs/${c.id}/cancel-pay`, { pay_id: k.pays[1].id })).status, 409);
  assert.equal((await api('POST', `/orgs/${c.id}/cancel-pay`, { pay_id: k.pays[0].id })).status, 200); k = (await api('GET', `/orgs/${c.id}`)).data; assert.equal(k.org.seats, 45);
  // keyingi davr oldingisining oxiridan
  assert.equal((await api('POST', `/orgs/${c.id}/pay`, { seats: 45, days: 30, method: 'card', amount: 600000 })).status, 200); k = (await api('GET', `/orgs/${c.id}`)).data; assert.equal(k.org.paid_until, day(44)); assert.equal(k.pays[0].amount, 600000);
  // kelishilgan narx
  await api('PATCH', `/orgs/${c.id}`, { price: 9000 }); assert.equal((await api('POST', `/orgs/${c.id}/quote`, { seats: 45, days: 30 })).data.amount, 405000);
  const cash = (await api('GET', '/cash')).data; assert.ok(cash.by.cash >= 675000 && cash.by.card >= 600000); assert.equal(cash.by.bank, 0); assert.ok(cash.rows.some((r) => r.cancelled));
  const x = await fetch(`${t.base}/api/owner/cash.xlsx`, { headers: { Authorization: `Bearer ${own}` } }); assert.equal(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  assert.equal((await api('DELETE', `/orgs/${c.id}`)).status, 409); // to'lovi bor
});

test("muddat o'tsa: muhlatda ochiq, keyin hammaga yopiq, to'lansa darhol ochiladi; ma'lumot saqlanadi", async () => {
  const c = await center({ seats: 5 }), s = (await add(c)).data, st = (await t.call('POST', '/api/auth/login', { body: { login: String(s.uid), password: s.password } })).data.token;
  const par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: phone(), code: s.parent_code, password: 'onasi123' } })).data.token; assert.ok(par);
  await setEnd(c.id, -5); assert.equal((await t.call('GET', '/api/student/course', { token: st })).status, 200); assert.equal((await api('GET', `/orgs/${c.id}`)).data.org.state, 'grace');
  assert.ok((await api('GET', '/home')).data.attention.some((a) => a.id === c.id));
  const q = (await api('POST', `/orgs/${c.id}/quote`, { seats: 5, days: 30 })).data; assert.equal(q.from, day(-4)); // muhlat kunlari bepul emas
  await setEnd(c.id, -6);
  for (const [tok, p] of [[st, '/api/student/course'], [par, '/api/parent/children'], [c.head, '/api/admin/students']]) { const r = await t.call('GET', p, { token: tok }); assert.equal(r.status, 403, p); assert.equal(r.data.org_closed, true); assert.equal(r.data.blocked, true); assert.equal(r.data.org.name, c.name); }
  assert.equal((await t.call('GET', '/api/auth/me', { token: st })).status, 200); const o = await t.call('GET', '/api/org', { token: c.head }); assert.equal(o.status, 200); assert.equal(o.data.org.sub.state, 'closed'); assert.equal(o.data.org.sub.next_amount, 75000);
  assert.equal((await t.call('GET', '/api/org', { token: st })).status, 403); // joy va to'lov faqat rahbarga
  assert.equal((await api('POST', `/orgs/${c.id}/pay`, { seats: 5, days: 30, method: 'cash' })).status, 200); assert.equal((await api('GET', `/orgs/${c.id}`)).data.org.paid_until, day(29)); // yopilgandan keyin bugundan
  assert.equal((await t.call('GET', '/api/student/course', { token: st })).status, 200);
  await api('POST', `/orgs/${c.id}/close`); assert.equal((await t.call('GET', '/api/student/course', { token: st })).status, 403); await api('POST', `/orgs/${c.id}/open`); assert.equal((await t.call('GET', '/api/student/course', { token: st })).status, 200);
  // rahbar parolini unutdi: yangi parol, eski seans yopiladi
  await new Promise((r) => setTimeout(r, 1100)); const rs = (await api('POST', `/orgs/${c.id}/reset`)).data.login; assert.equal((await t.call('GET', '/api/org', { token: c.head })).status, 401);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: String(rs.uid), password: rs.password } })).data.pin_set, false);
});

test("rahbar joy so'raydi: egasiga xabar boradi", async () => {
  const c = await center({ seats: 4 }); assert.equal((await t.call('POST', '/api/org/seats', { token: c.head, body: { seats: 10 } })).status, 200);
  const e = await Event.findOne({ type: 'org_seats', to: ownerId }).sort({ _id: -1 }).lean(); assert.match(e.title, /yana 10 ta joy/); assert.equal(e.org, 'main');
  const h = (await api('GET', '/home')).data.attention.find((a) => a.id === c.id); assert.equal(h.want_seats, 10);
  await api('POST', `/orgs/${c.id}/pay`, { seats: 14, days: 30, method: 'cash' }); assert.equal((await api('GET', `/orgs/${c.id}`)).data.org.want_seats, null);
});

test('eslatmalar: muddat yaqin, muhlat, yopilish — rahbarga va egasiga, har biri bir marta', async () => {
  const c = await center({ seats: 4 }), mine = () => O.run(c.id, () => Event.find({ type: 'org_pay' }).lean());
  await setEnd(c.id, 2); await B.platformTick(); await B.platformTick(); assert.equal((await mine()).length, 1); assert.match((await mine())[0].title, /2 kundan keyin tugaydi/);
  await setEnd(c.id, -1); await B.platformTick(); await setEnd(c.id, -8); await B.platformTick(); await B.platformTick(); const l = await mine(); assert.equal(l.length, 3); assert.ok(l.some((e) => /yopildi/.test(e.title)));
  assert.equal(await Event.countDocuments({ key: new RegExp(`^o:org:.*${c.id}`) }), 3);
});

test("yakka ustoz: o'zi rahbar, kamida 10 joy", async () => {
  assert.equal((await api('POST', '/orgs', { kind: 'teacher', head_name: 'Dilnoza Karimova', phone: phone(), seats: 9 })).status, 400);
  const c = await center({ kind: 'teacher', name: '', head_name: 'Dilnoza Karimova', seats: undefined }); assert.equal(c.name, 'Ustoz Karimova'); assert.equal(c.user.org.kind, 'teacher'); assert.equal(c.user.org.sub.seats, 10);
  assert.equal((await api('POST', `/orgs/${c.id}/quote`, { seats: 15, days: 30 })).data.amount, 225000);
});

test('kitob kodi: bir marta ishlaydi, ikki kishi birdan ishlata olmaydi, o\'chirilgani ishlamaydi', async () => {
  const b = (await api('POST', '/codes', { count: 5, days: 30, title: 'A1 kitob' })).data; assert.equal(b.count, 5);
  const list = (await api('GET', `/codes/${b.id}`)).data.rows; assert.match(list[0].code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal((await t.call('POST', '/api/solo/check', { body: { code: list[0].code.toLowerCase() } })).data.days, 30);
  const reg = (code, ph = phone()) => t.call('POST', '/api/solo/register', { body: { full_name: 'Kitob Oluvchi', phone: ph, password: 'parol123', level: 'elementary', code } });
  const two = await Promise.all([reg(list[0].code), reg(list[0].code)]); assert.deepEqual(two.map((r) => r.status).sort(), [201, 409]);
  const u = two.find((r) => r.status === 201).data; assert.equal(P.local(u.user.subscription_end_date), day(29)); assert.equal(u.user.org.kind, 'solo'); assert.equal(u.user.current_day, 91);
  assert.equal((await O.run('solo', () => User.countDocuments({ full_name: 'Kitob Oluvchi' }))), 1); // ikkinchisining hisobi ham qolmadi
  assert.equal((await t.call('POST', '/api/solo/redeem', { token: u.token, body: { code: list[1].code } })).data.until, day(59)); // ustiga qo'shiladi
  await api('POST', `/codes/${b.id}/off`); assert.equal((await t.call('POST', '/api/solo/redeem', { token: u.token, body: { code: list[2].code } })).status, 404);
  const g = (await api('GET', '/codes')).data.batches.find((x) => x.id === b.id); assert.deepEqual([g.count, g.used, g.off], [5, 2, 3]);
  assert.equal((await t.call('POST', '/api/solo/check', { body: { code: 'AAAA-AAAA' } })).status, 404);
  const c = await center({ seats: 3 }), s = (await add(c)).data, st = (await t.call('POST', '/api/auth/login', { body: { login: String(s.uid), password: s.password } })).data.token;
  assert.equal((await t.call('POST', '/api/solo/redeem', { token: st, body: { code: list[2].code } })).status, 409); // markaz o'quvchisi emas
});

test("mustaqil o'quvchi: sinov, muddat tugashi, qo'lda to'lov, ota-onasi; boshqa markazga aralashmaydi", async () => {
  const ph = phone(), r = await t.call('POST', '/api/solo/register', { body: { full_name: 'Sinov Bolasi', phone: ph, password: 'parol123' } }); assert.equal(r.status, 201);
  assert.equal(r.data.user.subscription.days_left, 3); assert.equal((await t.call('POST', '/api/solo/register', { body: { full_name: 'Sinov Bolasi', phone: ph, password: 'parol123' } })).status, 409);
  const id = r.data.user.id, tk = r.data.token; assert.equal((await t.call('GET', '/api/student/course', { token: tk })).status, 200);
  await O.run('solo', () => User.updateOne({ _id: id }, { $set: { subscription_end_date: P.endOfLocalDay(day(-1)), on_trial: false } })); assert.equal((await t.call('GET', '/api/student/course', { token: tk })).status, 403); // muhlat yo'q
  const row = (await api('GET', '/solo')).data.rows.find((x) => x.id === id); assert.equal(row.state, 'closed');
  assert.equal((await api('POST', `/solo/${id}/pay`, { days: 30, method: 'card' })).data.until, day(29)); assert.equal((await t.call('GET', '/api/student/course', { token: tk })).status, 200);
  assert.equal((await OrgPay.findOne({ user: id }).lean()).amount, 49000);
  const code = (await t.call('POST', '/api/solo/parent-code', { token: tk })).data.code, pr = await t.call('POST', '/api/auth/parent-register', { body: { phone: phone(), code, password: 'onasi123' } }); assert.equal(pr.status, 201);
  assert.equal((await t.call('GET', '/api/parent/children', { token: pr.data.token })).data.children.length, 1);
  assert.equal(await User.countDocuments({ full_name: 'Sinov Bolasi' }), 0); // 1-markaz ro'yxatida yo'q
});

test("bitta telefon ikki markazda: qaysi biri ekani so'raladi", async () => {
  const ph = phone(), a = await center({ phone: ph }), b = await center({ phone: ph }); // bir odam ikki markaz rahbari
  await O.run(b.id, async () => User.updateMany({ role: 'admin' }, { $set: { password_hash: (await O.run(a.id, () => User.findOne({ role: 'admin' }).lean())).password_hash } }));
  const r = await t.call('POST', '/api/auth/login', { body: { login: ph, password: a.login.password } }); assert.equal(r.status, 409); assert.equal(r.data.choose.length, 2);
  const p = await t.call('POST', '/api/auth/login', { body: { login: ph, password: a.login.password, pick: r.data.choose.find((x) => x.org === b.name).id } }); assert.equal(p.status, 200); assert.equal(p.data.user.org.name, b.name);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { login: ph, password: 'xato', pick: r.data.choose[0].id } })).status, 401);
  // boshqa markaz farzandining kodi: bu markaz hisobiga ulanmaydi, kod ham kuymaydi
  const s1 = (await add(a)).data, s2 = (await add(b)).data, par = (await t.call('POST', '/api/auth/parent-register', { body: { phone: phone(), code: s1.parent_code, password: 'onasi123' } })).data.token;
  assert.equal((await t.call('POST', '/api/parent/link', { token: par, body: { code: s2.parent_code } })).status, 409);
  assert.equal((await t.call('POST', '/api/auth/parent-register', { body: { phone: phone(), code: s2.parent_code, password: 'onasi123' } })).status, 201);
});

test('sayt arizasi: egasiga chiqadi, shundan mijoz ochiladi', async () => {
  const send = (x) => t.call('POST', '/api/public/request', { body: { kind: 'center', name: 'Zukko', person: 'Olim Zokirov', phone: '901119999', students: 120, ...x } });
  assert.equal((await send()).status, 201); assert.equal((await send({ students: 130 })).status, 200); assert.equal((await send({ website: 'spam', phone: '901118888' })).status, 200);
  const l = (await api('GET', '/requests')).data.rows; assert.equal(l.length, 1); assert.equal(l[0].students, 130); assert.equal((await api('GET', '/home')).data.requests, 1);
  await center({ name: 'Zukko', request_id: l[0].id }); assert.equal((await api('GET', '/requests')).data.rows[0].status, 'opened'); assert.equal((await api('GET', '/home')).data.requests, 0);
});

test("sozlamalar: narx o'zgaradi, noto'g'risi rad etiladi", async () => {
  assert.equal((await api('PUT', '/settings', { settings: { tiers: [{ upto: 30, price: 20000 }, { upto: null, price: 11000 }], solo_month: 59000 } })).status, 200);
  assert.equal(P.priceFor({ kind: 'center', price: null }, 30), 20000); assert.equal(P.priceFor({ kind: 'center', price: null }, 31), 11000); assert.equal((await t.call('GET', '/api/solo/info')).data.month, 59000);
  for (const tiers of [[], [{ upto: 50, price: 1 }], [{ upto: 50, price: 1 }, { upto: 40, price: 2 }, { upto: null, price: 1 }]]) assert.equal((await api('PUT', '/settings', { settings: { tiers } })).status, 400);
  assert.equal((await api('PUT', '/settings', { settings: {}, main: { name: 'Husanboy Markazi', phone: '901234567' } })).status, 200); assert.equal((await t.call('GET', '/api/auth/me', { token: own })).data.user.org.name, 'Husanboy Markazi');
});

test("mustaqil o'quvchilar bir-birining to'liq ismi va rasmini ko'rmaydi, yozisha olmaydi", async () => {
  const N = require('../lib/publicName'); assert.deepEqual(['Husanboy Qosimov', 'Qosimov Husanboy', 'Aziza', "Oydin Mirzayeva Karim qizi"].map(N.shortName), ['Husanboy Q.', 'Husanboy Q.', 'Aziza', 'Oydin M.']);
  const mk = async (full_name) => (await t.call('POST', '/api/solo/register', { body: { full_name, phone: phone(), password: 'parol123' } })).data, a = await mk('Gulnora Sirojiddinova'), b = await mk('Bobur Maxfiyev');
  await O.run('solo', async () => { await User.updateOne({ _id: a.user.id }, { $set: { avatar: '/uploads/avatar-x.jpg', xp: 50, week_xp: 50, week_key: require('../services/gameService').weekKey ? require('../services/gameService').weekKey() : '' } }); await require('../models/DayScore').create({ user: a.user.id, day: 1, date: today, score: 90 }); });
  const all = await Promise.all(['/api/class/roster', '/api/class/table', '/api/student/leaderboard', '/api/student/standings?period=all', '/api/student/game/board', '/api/feed', '/api/honors/today'].map((p) => t.call('GET', p, { token: b.token })));
  for (const [i, r] of all.entries()) { assert.equal(r.status, 200, String(i)); const s = JSON.stringify(r.data); assert.doesNotMatch(s, /Sirojiddinova|avatar-x/, String(i)); } assert.match(JSON.stringify(all[0].data), /Gulnora S\./); assert.match(JSON.stringify(all[0].data), /Bobur Maxfiyev/); assert.match(JSON.stringify(all[3].data), /Gulnora S\./);
  assert.equal((await t.call('POST', '/api/class/messages', { token: b.token, body: { to: a.user.id, body: 'salom' } })).status, 403);
});
