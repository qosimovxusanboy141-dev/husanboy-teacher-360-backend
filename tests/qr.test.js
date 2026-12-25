/** Sayt uchun QR bilan kirish: kompyuter ekrani, bir martalik havola, media cookie */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WEB = fs.mkdtempSync(path.join(os.tmpdir(), 'htweb-'));
process.env.WEB_DIR = WEB;
for (const [f, t] of Object.entries({ 'index.html': '<!doctype html><title>ilova</title>', 'assets/a.js': 'let a=1', 'icons/i.png': 'x', 'lessons/A1/d1.json': '{"dars":1}', 'mp3/a.mp3': 'AUDIO', 'kurs/pg/a.txt': 'DARS'.repeat(500), 'kurs/pg/a.txt.gz': require('zlib').gzipSync('DARS'.repeat(500)), 'manifest.webmanifest': '{"start_url":"./"}' })) { fs.mkdirSync(path.dirname(path.join(WEB, f)), { recursive: true }); fs.writeFileSync(path.join(WEB, f), t); }
const H = require('./helpers');
const O = require('../lib/org');
const P = require('../lib/platform');
const Org = require('../models/Org');
const QrLogin = require('../models/QrLogin');
const { User } = H;
let t, own;
before(async () => { t = await H.setup(); own = await t.makeAdmin('Bosh Egasi'); await P.boot(); });
after(async () => { await t.teardown(); fs.rmSync(WEB, { recursive: true, force: true }); });
const get = (p, h = {}) => fetch(t.base + p, { headers: h, redirect: 'manual' });
const st = async (c, s) => (await get(`/api/auth/qr/status/${c}`, { 'X-Qr-Secret': s })).json();
const media = async (token) => { const r = await fetch(`${t.base}/api/auth/web-session`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }); return { status: r.status, cookie: String(r.headers.get('set-cookie') || '').split(';')[0], raw: String(r.headers.get('set-cookie') || '') }; };

test("kompyuter: ekrandagi kod, telefonda tasdiqlash, token bir marta beriladi", async () => {
  const s = await t.makeStudent('Nihola Kompyuter'), q = (await t.call('POST', '/api/auth/qr/create')).data;
  assert.match(q.code, /^[A-HJ-NP-Z2-9]{8}$/); assert.ok(q.secret.length >= 30); assert.match(q.payload, new RegExp(`/q/${q.code}$`)); assert.ok(!q.payload.includes(q.secret));
  assert.equal((await st(q.code, q.secret)).status, 'pending'); assert.equal((await st(q.code, 'boshqa')).status, 'expired'); // QR rasmini ko'rgan odam holatni ham, tokenni ham ololmaydi
  assert.equal((await t.call('GET', `/api/auth/qr/look/${q.code}`)).status, 401); assert.equal((await t.call('GET', `/api/auth/qr/look/${q.code}`, { token: s.token })).status, 200);
  assert.equal((await t.call('POST', '/api/auth/qr/approve', { body: { code: q.code } })).status, 401);
  assert.equal((await t.call('POST', '/api/auth/qr/approve', { token: s.token, body: { code: `https://ht.uz/q/${q.code.toLowerCase()}` } })).status, 200); assert.equal((await t.call('POST', '/api/auth/qr/approve', { token: own, body: { code: q.code } })).status, 404); // birinchi tasdiqlagan kiradi
  assert.equal((await st(q.code, 'boshqa')).status, 'expired');
  const a = await Promise.all([st(q.code, q.secret), st(q.code, q.secret)]); assert.deepEqual(a.map((x) => x.status).sort(), ['approved', 'expired']); const ok = a.find((x) => x.status === 'approved'); assert.equal(ok.user.full_name, 'Nihola Kompyuter'); assert.equal((await t.call('GET', '/api/auth/me', { token: ok.token })).status, 200);
  assert.equal((await st(q.code, q.secret)).status, 'expired');
  const o = (await t.call('POST', '/api/auth/qr/create')).data; await QrLogin.updateOne({ code: o.code }, { $set: { expires_at: new Date(Date.now() - 1) } }); assert.equal((await t.call('POST', '/api/auth/qr/approve', { token: s.token, body: { code: o.code } })).status, 404);
  // Rahbar tasdiqlasa kompyuterda PIN ham so'raladi
  const h = (await t.call('POST', '/api/auth/qr/create')).data; await t.call('POST', '/api/auth/qr/approve', { token: own, body: { code: h.code } }); const r = await st(h.code, h.secret); assert.equal(r.pin_required, true); assert.equal((await t.call('GET', '/api/admin/students', { token: r.token })).status, 403);
});

test("bir martalik havola: o'zi uchun va markaz bergan, faqat bir marta", async () => {
  const s = await t.makeStudent('Azizbek Havola'), id = String(s.user._id || s.user.id), key = (u) => u.split('/k/')[1];
  const a = (await t.call('POST', '/api/auth/qr/link', { token: s.token })).data; assert.equal((await get(`/k/${key(a.url)}`)).headers.get('location'), `/app/#k=${key(a.url)}`);
  const b = (await t.call('POST', '/api/auth/qr/link', { token: s.token })).data; assert.equal((await t.call('POST', '/api/auth/qr/use', { body: { key: key(a.url) } })).status, 404); // yangisi eskisini bekor qiladi
  for (let i = 0; i < 2; i++) assert.equal((await t.call('POST', '/api/auth/qr/peek', { body: { key: key(b.url) } })).data.name, 'Azizbek Havola'); // oldindan ochib ko'rish havolani ishlatib yubormaydi
  const two = await Promise.all([1, 2].map(() => t.call('POST', '/api/auth/qr/use', { body: { key: key(b.url) } }))); assert.deepEqual(two.map((x) => x.status).sort(), [200, 404]); const tok = two.find((x) => x.status === 200).data; assert.equal((await t.call('GET', '/api/auth/me', { token: tok.token })).data.user.full_name, 'Azizbek Havola');
  assert.equal((await QrLogin.countDocuments({ code: key(b.url) })), 0); // bazada kalitning o'zi yo'q, faqat xeshi
  assert.equal((await t.call('POST', '/api/auth/qr/link', { token: own })).status, 403);
  const c = await t.call('POST', `/api/staff/students/${id}/login-qr`, { token: own }); assert.equal(c.status, 201); assert.equal(c.data.name, 'Azizbek Havola'); assert.equal((await t.call('POST', `/api/staff/students/${id}/login-qr`, { token: s.token })).status, 403);
  await t.call('POST', '/api/owner/orgs', { token: own, body: { kind: 'center', name: 'Begona Markaz', head_name: 'Begona Rahbar', phone: '902223344', seats: 5, days: 3 } }); const org = await Org.findOne({ name: 'Begona Markaz' }).lean(); const head = await O.run(String(org._id), () => User.findOne({ role: 'admin' }).lean()); const ht = require('jsonwebtoken').sign({ id: head._id, pin: true }, process.env.JWT_SECRET);
  assert.equal((await t.call('POST', `/api/staff/students/${id}/login-qr`, { token: ht })).status, 404); // boshqa markaz bola uchun kod ololmaydi
  const k = (await t.call('POST', '/api/auth/qr/handoff', { token: s.token })).data.key; assert.equal((await t.call('POST', '/api/auth/qr/use', { body: { key: k } })).status, 200); assert.equal((await t.call('POST', '/api/auth/qr/handoff', { token: own })).data.key, null);
});

test('media: faqat hisobiga kirgan odamga; yopilgan hisobga berilmaydi', async () => {
  assert.equal((await get('/app/')).status, 200); assert.equal((await get('/app/assets/a.js')).status, 200); assert.equal((await get('/app/icons/i.png')).status, 200);
  for (const p of ['/app/lessons/A1/d1.json', '/app/mp3/a.mp3', '/app/lessons/..%2flessons/A1/d1.json', '/app/assets/..%2flessons/A1/d1.json', '/app/yoq.txt']) assert.equal((await get(p)).status, 401, p);
  const raw = await new Promise((ok) => { const u = new URL(t.base), c = require('net').connect(u.port, u.hostname, () => c.write('GET /app/assets/../lessons/A1/d1.json HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')); let b = ''; c.on('data', (d) => { b += d; }); c.on('end', () => ok(b)); }); assert.match(raw, /^HTTP\/1\.1 401/); assert.ok(!raw.includes('dars'));
  const s = await t.makeStudent('Media Bolasi'), m = await media(s.token); assert.equal(m.status, 200); assert.match(m.raw, /HttpOnly/i); assert.match(m.raw, /Path=\/app/i);
  const g = await get('/app/lessons/A1/d1.json', { Cookie: m.cookie }); assert.equal(g.status, 200); assert.deepEqual(await g.json(), { dars: 1 }); const rg = await get('/app/mp3/a.mp3', { Cookie: m.cookie, Range: 'bytes=1-2' }); assert.equal(rg.status, 206); assert.equal(await rg.text(), 'UD');
  assert.equal((await get('/app/lessons/A1/d1.json', { Cookie: `ht_media=${s.token}` })).status, 401); assert.equal((await t.call('GET', '/api/auth/me', { token: m.cookie.split('=')[1] })).status, 401); // kirish tokeni va media kaliti bir-birining o'rniga o'tmaydi
  const b = await t.makeStudent('Yopiq Bola'); await User.updateOne({ full_name: 'Yopiq Bola' }, { $set: { subscription_end_date: new Date('2026-01-01'), on_trial: false, extension_until: null } }); assert.equal((await get('/app/mp3/a.mp3', { Cookie: (await media(b.token)).cookie })).status, 403);
  // oldindan siqilgan nusxa: himoyasi ham, mazmuni ham bir xil
  const z = await get('/app/kurs/pg/a.txt', { Cookie: m.cookie }); assert.equal(z.headers.get('content-encoding'), 'gzip'); assert.match(z.headers.get('content-type'), /^text\/plain/); assert.equal(await z.text(), 'DARS'.repeat(500)); assert.equal((await get('/app/kurs/pg/a.txt')).status, 401); assert.equal((await get('/app/kurs/pg/a.txt.gz')).status, 401);
  assert.equal((await (await get('/app/manifest.webmanifest?k=' + 'a'.repeat(32))).json()).start_url, '/app/#k=' + 'a'.repeat(32)); assert.equal((await (await get('/app/manifest.webmanifest')).json()).start_url, './');
  assert.equal((await fetch(`${t.base}/api/auth/web-session`, { method: 'POST' })).status, 401); const r = await get('/app'); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), '/app/');
});
