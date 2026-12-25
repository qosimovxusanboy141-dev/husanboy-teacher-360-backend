/**
 * Onlayn to'lov sahifasi.
 *  GET  /pay/:token                 to'lov sahifasi (public/pay.html)
 *  GET  /api/pay/order/:token       sahifa uchun: nima uchun, qancha, qaysi tizimlar
 *  POST /api/pay/org    { mode, seats, days }   (markaz rahbari) buyurtma -> { url }
 *  POST /api/pay/solo   { days }                (mustaqil o'quvchi) buyurtma -> { url }
 *  POST /api/pay/client/:id { mode, seats, days } (egasi) mijozga yuboriladigan havola -> { url }
 *  Payme va Click so'rovlari: lib/pay/payme.js, lib/pay/click.js
 */
const path = require('path');
const P = require('../lib/platform');
const O = require('../lib/org');
const Pay = require('../lib/pay');
const Orders = require('../lib/pay/orders');
const { PayOrder } = require('../models/PayOrder');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message }); console.error("to'lov xatosi:", e); res.status(500).json({ message: 'Server xatosi' }); } };
const base = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const urlOf = (req, o) => `${base(req)}/pay/${o.token}`;
const ready = () => { if (!Pay.enabled().length) throw P.bad(503, "Onlayn to'lov hali ulanmagan"); };
const out = (req, o) => ({ url: urlOf(req, o), no: o.no, amount: o.amount, title: o.title });

const forOrg = wrap(async (req, res) => { ready(); const o = await Orders.forOrg(O.one(), req.body || {}); res.status(201).json(out(req, o)); });
const forClient = wrap(async (req, res) => { ready(); if (!/^[a-f0-9]{24}$/i.test(req.params.id)) throw P.bad(404, 'Mijoz topilmadi'); const o = await Orders.forOrg(req.params.id, req.body || {}); res.status(201).json(out(req, o)); });
const forSolo = wrap(async (req, res) => { ready(); if (O.one() !== P.SOLO) throw P.bad(409, "Siz markazda o'qiysiz. To'lovni markazingizga qiling."); const o = await Orders.forSolo(req.user, Math.round(Number((req.body || {}).days))); res.status(201).json(out(req, o)); });

const info = wrap(async (req, res) => {
  const o = await PayOrder.findOne({ token: String(req.params.token) }).lean(); if (!o) throw P.bad(404, 'Buyurtma topilmadi');
  const c = o.state === 'paid' ? { why: 'paid' } : await Orders.check(o.no), back = urlOf(req, o);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ no: o.no, title: o.title, amount: o.amount, days: o.days, state: c.why || 'new', solo: o.kind === 'solo', applied: o.applied, providers: c.why ? [] : Object.values(Pay.PROVIDERS).filter((p) => p.ready()).map((p) => ({ id: p.id, name: p.name, url: p.link(o, back) })) });
});
const page = (req, res) => res.sendFile(path.join(__dirname, '../public/pay.html'));
module.exports = { forOrg, forClient, forSolo, info, page };
