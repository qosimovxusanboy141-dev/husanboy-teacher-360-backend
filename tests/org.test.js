/**
 * Markazlar orasidagi devor. Ikki markaz: guruh nomi bir xil ("Alpha"), odamlar boshqa.
 *  1) B markazning rahbari, administratori, ustozi, o'quvchisi va ota-onasi HAMMA GET manzilni ochadi — A ning izi chiqmasligi kerak;
 *  2) shu odamlar HAMMA yozuv manziliga A ning id lari bilan so'rov yuboradi — A ning bazadagi yozuvlari o'zgarmasligi kerak;
 *  3) har bir model devorga ulangan yoki umumiyligi ochiq yozilgan.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const H = require('./helpers');
const O = require('../lib/org');
const P = require('../lib/platform');
const { User } = H;
const M = Object.fromEntries(fs.readdirSync(path.join(__dirname, '../models')).map((f) => [f.slice(0, -3), require('../models/' + f)]));
const today = new Date(Date.now() + 5 * 36e5).toISOString().slice(0, 10), month = today.slice(0, 7);
let t, B, routes; const ids = {}, tok = {};

/** Hamma yo'l: [usul, manzil] (":id" qoldiriladi) */
function allRoutes() {
  const srv = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8'), pre = { adminRoutes: '/api/admin', studentRoutes: '/api/student', classRoutes: '/api/class', authRoutes: '/api/auth' };
  for (const m of srv.matchAll(/app\.use\('([^']+)', require\('\.\/routes\/(\w+)'\)\)/g)) pre[m[2]] = m[1];
  const out = [['get', '/api/passport/:id']];
  for (const f of fs.readdirSync(path.join(__dirname, '../routes'))) {
    const n = f.slice(0, -3); if (n === 'telegramRoutes') continue;
    const s = fs.readFileSync(path.join(__dirname, '../routes', f), 'utf8');
    for (const m of s.matchAll(/(\w+)\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) { const base = n === 'staffRoutes' ? (m[1].startsWith('p') ? '/api/parent' : '/api/staff') : pre[n]; assert.ok(base, `${f}: server.js da manzili topilmadi`); out.push([m[2], base + (m[3] === '/' ? '' : m[3])]); }
  }
  return out;
}
const snap = async () => { const o = {}; for (const m of Object.values(mongoose.models)) if (m.schema.$tenant) o[m.modelName] = await m.collection.find({ org: 'main' }).sort({ _id: 1 }).toArray(); return o; };
const strip = (d) => { const { last_seen, updatedAt, read_by, ...x } = d; return JSON.stringify(x); };

before(async () => {
  t = await H.setup(); process.env.EVENT_RULES_ON_READ = '0';
  await P.boot();
  B = String((await M.Org.create({ name: 'SIRB markaz', kind: 'center', seats: 500, paid_until: new Date(Date.now() + 90 * 864e5) }))._id);
  for (const [k, org] of [['A', 'main'], ['B', B]]) await O.run(org, async () => {
    const hash = bcrypt.hashSync('pass12345', 4), mk = async (x) => User.create({ password_hash: hash, uid: await require('../lib/uid').nextUid(), ...x });
    const adm = await mk({ full_name: `SIR${k} Rahbar`, role: 'admin', pin_hash: bcrypt.hashSync('1234', 4) });
    const adm2 = await mk({ full_name: `SIR${k} Administrator`, role: 'administrator', pin_hash: bcrypt.hashSync('1234', 4) });
    const g = await M.Group.create({ name: 'Alpha', name_key: 'alpha', lesson_time: '15:00' });
    const st = await mk({ full_name: `SIR${k} Oquvchi`, role: 'student', group_name: 'Alpha', monthly_fee: 300000, ball: 50, course_day: 5, current_day: 5, subscription_end_date: new Date(Date.now() + 20 * 864e5), payments: [{ kind: 'period', start: new Date(), days: 30, amount: 300000, period: month, pid: 'p' + k, note: `SIR${k} izoh` }] });
    const kid = await mk({ full_name: `SIR${k} Kichkina`, role: 'student', group_name: 'Alpha', program: 'kids', subscription_end_date: new Date(Date.now() + 20 * 864e5) });
    const te = await mk({ full_name: `SIR${k} Ustoz`, role: 'teacher', teacher_groups: ['Alpha'], phone: '998901112233' }); // bir ustoz ikki markazda: telefon bir xil
    const pa = await mk({ full_name: `SIR${k} Ota`, role: 'parent', children: [st._id, kid._id], phone: '998901112244' });
    const lead = await M.Lead.create({ name: `SIR${k} Lid`, phone: '998901112255' });
    const ds = await M.DayScore.create({ user: st._id, date: today, day: 5, score: 90, group_name: 'Alpha' });
    await M.VocabScore.create({ user: st._id, date: today, day: 5, pct: 90, group_name: 'Alpha', words: 20 });
    const post = await M.Post.create({ user: st._id, key: 'd5', title: `SIR${k} post`, group_name: 'Alpha', kind: 'day', track: 'main' });
    await M.AuditLog.create({ kind: 'payment', action: `SIR${k} amal`, by_name: `SIR${k}` });
    await M.Attendance.create({ user: st._id, date: today, status: 'present', note: `SIR${k} izoh` });
    await M.JournalLog.create({ by: te._id, by_name: `SIR${k}`, student: st._id, student_name: `SIR${k}`, group_name: 'Alpha', date: today, field: 'davomat', from: '', to: 'Keldi' });
    const ev = await M.Event.create({ type: 'attendance', title: `SIR${k} xabar`, student: st._id, group: 'Alpha', to: [st._id, pa._id, te._id, adm._id], key: 'umumiy-kalit' });
    const ann = await M.Announcement.create({ title: `SIR${k} elon`, body: 'x', author: adm._id, status: 'approved', starts_at: new Date(Date.now() - 1000), ends_at: new Date(Date.now() + 864e5) }).catch(() => null);
    const task = await M.Task.create({ title: `SIR${k} vazifa`, group_name: 'Alpha', due_at: new Date(Date.now() + 864e5), by: te._id, kind: 'written', targets: [st._id] }).catch(() => null);
    const exam = await M.Exam.create({ title: `SIR${k} imtihon`, group: 'Alpha', by: te._id, level: 'A1', due: today }).catch(() => null);
    const live = await M.LiveRoom.create({ title: `SIR${k} jonli`, kind: 'lesson', group_name: 'Alpha', host: te._id, starts_at: new Date(), status: 'live' }).catch(() => null);
    await M.Message.create({ from: pa._id, to: te._id, body: `SIR${k} savol` });
    await M.BookScore.create({ user: st._id, level: 'A1', unit: 1, day: 1, group_name: 'Alpha', date: today, correct: 8, total: 10, pct: 80, src: 'class' }).catch(() => null);
    await M.Honor.create({ kind: 'day_hero', track: 'main', period: today, user: st._id, user_name: `SIR${k} Oquvchi`, group_name: 'Alpha', from: new Date(Date.now() - 1000), until: new Date(Date.now() + 864e5), auto_key: 'day_hero|main|x|' });
    ids[k] = { adm: adm._id, adm2: adm2._id, st: st._id, kid: kid._id, te: te._id, pa: pa._id, group: g._id, lead: lead._id, ds: ds._id, post: post._id, ev: ev._id, ann: ann && ann._id, task: task && task._id, exam: exam && exam._id, live: live && live._id, uid: { adm: adm.uid, adm2: adm2.uid, st: st.uid, te: te.uid, pa: pa.uid } };
  });
  for (const r of ['adm', 'adm2', 'st', 'te', 'pa']) {
    tok[r] = (await t.call('POST', '/api/auth/login', { body: { login: String(ids.B.uid[r]), password: 'pass12345' } })).data.token;
    if (r.startsWith('adm')) tok[r] = await t.withPin(tok[r]);
    assert.ok(tok[r], r);
  }
  routes = allRoutes();
});
after(async () => { await t.teardown(); });

test("har bir model devorga ulangan (yoki umumiy ekani ochiq yozilgan)", () => {
  // Umumiy jadvallar: kirishdan oldin kerak bo'ladigan yoki faqat egasi va fon ishlari ishlatadiganlar
  const GLOBAL = ['Org', 'OrgPay', 'Setting', 'Counter', 'ReportRun', 'NotifyLog', 'BotState', 'LiveMeter', 'StoredImage', 'ParentCode', 'AccessCode', 'OrgRequest', 'BookLead', 'PayOrder', 'PayTx', 'QrLogin'];
  for (const [n, m] of Object.entries(mongoose.models)) assert.equal(!!m.schema.$tenant, !GLOBAL.includes(n), `${n}: markazga tegishli modelga schema.plugin(tenant) yozing yoki umumiy ro'yxatga qo'shing`);
});

test('boshqa markaz hech bir GET manzilda ko\'rinmaydi', async () => {
  const q = (id) => `?group=Alpha&group_name=Alpha&date=${today}&month=${month}&m=${month}&student=${id}&child=${id}&id=${id}&user=${id}&with=${id}`;
  const leaks = [], crash = []; let ok = 0, n = 0; const own = [];
  for (const [m, u] of routes) {
    if (m !== 'get') continue;
    const targets = /:/.test(u) ? Object.entries(ids.A).filter(([k, v]) => v && k !== 'uid').map(([, v]) => String(v)) : [String(ids.A.st)];
    for (const id of targets) for (const r of Object.keys(tok)) {
      const res = await fetch(t.base + u.replace(/:\w+\??/g, id) + q(id), { headers: { Authorization: 'Bearer ' + tok[r] } });
      const b = Buffer.from(await res.arrayBuffer()).toString('utf8'); n++;
      if (res.status === 200) ok++; if (res.status >= 500) crash.push(`${r} ${u} ${b.slice(0, 80)}`);
      if (/SIRA/.test(b) || (res.status === 200 && Object.entries(ids.A).some(([k, v]) => v && k !== 'uid' && String(v) !== id && b.includes(String(v))))) leaks.push(`${r} ${u}`);
      if (/SIRB/.test(b)) own.push(u);
    }
  }
  assert.deepEqual([...new Set(leaks)], []); assert.deepEqual([...new Set(crash)], []);
  assert.ok(ok > 150, `${ok} ta manzil ochildi (${n} so'rov)`); assert.ok(new Set(own).size > 30, `o'z ma'lumoti ${new Set(own).size} manzilda ko'rindi`); // sinov bo'sh javoblarga emas, haqiqiy ma'lumotga qaraganini bildiradi
});

test("boshqa markazning yozuvini hech bir yozuv manzili o'zgartira olmaydi", async () => {
  const before_ = await snap(); const hits = []; let n = 0, ok = 0;
  const skip = /^\/api\/(auth\/(pin|delete-account|change-password|register|setup|login)|owner)/; // o'z hisobini o'zgartiradi yoki kirishga tegishli
  for (const [m, u] of routes) {
    if (m === 'get' || skip.test(u)) continue;
    const targets = /:/.test(u) ? Object.entries(ids.A).filter(([k, v]) => v && k !== 'uid').map(([, v]) => String(v)) : [String(ids.A.st)];
    for (const id of targets) for (const r of Object.keys(tok)) {
      const body = { student_id: String(ids.A.st), student: String(ids.A.st), child: String(ids.A.st), child_id: String(ids.A.st), user_id: String(ids.A.st), user: String(ids.A.st), to: String(ids.A.pa), teacher_id: String(ids.A.te), teacher: String(ids.A.te), student_ids: [String(ids.A.st)], ids: [String(ids.A.st)], targets: [String(ids.A.st)], groups: ['Alpha'], group: 'Alpha', group_name: 'Alpha', date: today, day: 3, status: 'absent', items: [], marks: [{ student_id: String(ids.A.st), lesson_date: today, date: today, status: 'absent' }], amount: 1000, days: 7, start: today, from: today, until: null, reason: 'Sinov uchun', title: 'Sinov', body: 'Sinov matni', text: 'Sinov', full_name: 'Sinov Ism', name: 'Sinov', new_name: 'Beta', password: 'yangi12345', fee: 1, monthly_fee: 1, note: 'x', week: 1, level: 'A1', unit: 1, ball: 5, delta: 5, kind: 'written', mode: 'day', program: 'kids', audience: 'all', state: { cv: 360, d: {} } };
      const res = await fetch(t.base + u.replace(/:\w+\??/g, id), { method: m.toUpperCase(), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok[r] }, body: JSON.stringify(body) });
      const x = await res.text(); n++; if (res.status < 300) ok++; if (/SIRA/.test(x)) hits.push(`${r} ${m} ${u} -> ${x.slice(0, 120)}`);
    }
  }
  await new Promise((r) => setTimeout(r, 400)); // javobdan keyingi yozuvlar (tarix) tugasin
  const now = await snap(); const changed = [];
  for (const [k, list] of Object.entries(before_)) { const by = new Map(now[k].map((d) => [String(d._id), strip(d)])); for (const d of list) if (by.get(String(d._id)) !== strip(d)) changed.push(`${k} ${d.full_name || d.title || d._id}`); if (now[k].length !== list.length) changed.push(`${k}: ${list.length} -> ${now[k].length}`); }
  assert.deepEqual(hits, []); assert.deepEqual(changed, []); assert.ok(ok > 25, `${ok}/${n} ta yozuv o'z markazida bajarildi`);
});
