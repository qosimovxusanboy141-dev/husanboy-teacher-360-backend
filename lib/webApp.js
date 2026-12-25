/**
 * Saytdagi ilova: /app/ (kompyuter va iPhone). Fayllari WEB_DIR papkasida (ilova loyihasida `npm run web:build` yig'adi).
 *  Ochiq: faqat kirish oynasi uchun kerak bo'lgan qobiq (index.html, assets, icons, fonts, img).
 *  Yopiq: darslar, audio, video, mock, kitob — faqat hisobiga kirgan odamga (ht_media cookie). Havolaning o'zi ishlamaydi.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const O = require('./org');
const COOKIE = 'ht_media', OPEN = /^\/(assets|icons|fonts|img)\/|^\/(index\.html|manifest\.webmanifest|favicon\.ico|sw\.js)?$/;
const dir = () => path.resolve(process.env.WEB_DIR || path.join(__dirname, '../public/app'));

const cookie = (req) => { const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`)); return m ? decodeURIComponent(m[1]) : ''; };
/* Hisob hali ham ochiqmi: 60 soniyada bir marta bazadan. Yopilgan yoki o'chirilgan hisobga media berilmaydi. */
const alive = new Map(), used = new Map();
async function allowed(id) {
  const c = alive.get(id); if (c && Date.now() - c.at < 60000) return c.ok;
  const User = require('../models/User'), P = require('./platform');
  const u = await O.all(() => User.findById(id).select('role status org subscription_end_date extension_until on_trial').lean());
  let ok = !!u; if (u && O.orgOf(u) !== O.MAIN) ok = P.stateOf(await P.getOrg(O.orgOf(u))).state !== 'closed';
  if (ok && u.role === 'student') ok = O.run(O.orgOf(u), () => require('./subscription').subscriptionInfo(u).state !== 'blocked');
  if (alive.size > 5000) alive.clear(); alive.set(id, { at: Date.now(), ok }); return ok;
}
/** Bitta hisobdan soatiga 4000 tadan ortiq fayl: oddiy o'qishda bo'lmaydi, darslarni ko'chirib olayotgan dastur bo'ladi */
function tooMany(id) { const h = Math.floor(Date.now() / 3600e3), c = used.get(id); if (!c || c.h !== h) { if (used.size > 5000) used.clear(); used.set(id, { h, n: 1 }); return false; } c.n++; return c.n > 4000; }

async function guard(req, res, next) {
  // Manzil ochilgan holida tekshiriladi: "assets/..%2flessons" kabi aylanma yo'l bilan yopiq fayl ochilmasin
  let p; try { p = decodeURIComponent(req.path); } catch (e) { return res.status(400).type('txt').send("Manzil noto'g'ri"); }
  if (/\.\.|[\\\0]/.test(p)) return res.status(401).type('txt').send('Avval hisobingizga kiring');
  if (OPEN.test(p)) return next();
  try {
    const d = jwt.verify(cookie(req), process.env.JWT_SECRET); if (d.use !== 'media') throw new Error('media emas');
    if (!(await allowed(String(d.id)))) return res.status(403).type('txt').send('Darslar yopiq');
    if (tooMany(String(d.id))) return res.status(429).type('txt').send("Juda ko'p so'rov. Birozdan keyin davom eting.");
    return next();
  } catch (e) { return res.status(401).type('txt').send('Avval hisobingizga kiring'); }
}
const cacheFor = (res, p) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(p) ? 'public, max-age=31536000, immutable' : /\.(html|webmanifest)$|[\\/]sw\.js$/.test(p) ? 'private, no-cache' : 'private, max-age=604800');
/** Oldindan siqilgan nusxa (.gz, `npm run web:build` tayyorlaydi): har safar qayta siqilmaydi, tez ketadi */
const zipped = (root) => (req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) || !/\bgzip\b/.test(req.get('accept-encoding') || '')) return next();
  let p; try { p = decodeURIComponent(req.path); } catch (e) { return next(); }
  if (p.endsWith('/')) p += 'index.html'; const ext = path.extname(p); if (!/^\.(html|js|css|json|txt|svg|webmanifest)$/.test(ext)) return next();
  const file = path.join(root, p); if (!file.startsWith(root + path.sep) || !fs.existsSync(`${file}.gz`)) return next();
  res.type(ext === '.webmanifest' ? 'application/manifest+json' : ext); res.setHeader('Content-Encoding', 'gzip'); res.vary('Accept-Encoding'); cacheFor(res, file);
  return res.sendFile(`${file}.gz`, { headers: { 'Content-Type': res.getHeader('Content-Type') } }, (e) => { if (e && !res.headersSent) { res.removeHeader('Content-Encoding'); next(); } });
};
/** iPhone bosh ekrani: manzilda bir martalik kalit bo'lsa, ilova birinchi ochilishda parolsiz kiradi (qrController.handoff) */
function manifest(root) {
  return (req, res, next) => {
    const k = String(req.query.k || ''); if (!/^[\w-]{20,60}$/.test(k)) return next();
    try { const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8')); res.setHeader('Cache-Control', 'no-store'); return res.type('application/manifest+json').send(JSON.stringify({ ...m, start_url: `/app/#k=${k}`, id: '/app/' })); } catch (e) { return next(); }
  };
}
function mount(app) {
  const root = dir();
  app.get('/app/manifest.webmanifest', manifest(root));
  app.use('/app', (req, res, next) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN'); res.setHeader('X-Robots-Tag', 'noindex');
    if (req.path === '/' && !/\/app\/(\?|$)/.test(req.originalUrl)) return res.redirect(301, `/app/${req.originalUrl.slice(4)}`); // nisbiy manzillar ishlashi uchun oxirida / bo'lsin
    next();
  }, guard, zipped(root), express.static(root, { index: 'index.html', dotfiles: 'deny', setHeaders: cacheFor }), (req, res) => (req.path === '/' ? res.status(503).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><p style="font:18px system-ui;padding:40px;text-align:center">Saytdagi ilova hali joylanmagan.</p>') : res.status(404).type('txt').send('Topilmadi')));
}
const present = () => fs.existsSync(path.join(dir(), 'index.html'));
module.exports = { mount, present, dir, COOKIE };
