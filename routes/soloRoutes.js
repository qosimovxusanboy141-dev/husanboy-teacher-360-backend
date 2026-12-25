/** Mustaqil o'quvchi. Kod tanlab urinishdan himoya: bir tarmoqdan 15 daqiqada 20 ta xato urinish. */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect, allow } = require('../middleware/auth');
const c = require('../controllers/soloController');
const r = express.Router();
const mk = (limit, min, skip) => rateLimit({ windowMs: min * 60 * 1000, limit, skipSuccessfulRequests: skip, standardHeaders: true, legacyHeaders: false, message: { message: "Juda ko'p urinish. Birozdan so'ng qayta urinib ko'ring." } });
const codeLim = mk(20, 15, true), regLim = mk(20, 60, false);
r.get('/info', c.info);
r.get('/price', protect, allow('student'), c.price);
r.post('/check', codeLim, c.check);
r.post('/register', regLim, c.register);
r.post('/redeem', protect, allow('student'), codeLim, c.redeem);
r.post('/parent-code', protect, allow('student'), regLim, c.parentCode);
r.get('/ask', protect, allow('student'), c.askGet);
r.post('/ask', protect, allow('student'), regLim, c.ask);
module.exports = r;
