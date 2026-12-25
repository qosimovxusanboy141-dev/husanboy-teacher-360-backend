const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect, adminOnly, ownerOnly, allow } = require('../middleware/auth');
const { PROVIDERS } = require('../lib/pay');
const c = require('../controllers/payController');
const r = express.Router();
const lim = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => String(req.user._id), validate: false, message: { message: "Ko'p so'rov yuborildi. Keyinroq urinib ko'ring." } });
const look = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { message: 'Birozdan keyin yangilang.' } });
// To'lov tizimlari: har biri o'z imzosi/kaliti bilan tekshiriladi
r.post('/payme', PROVIDERS.payme.webhook);
r.post('/click/prepare', express.urlencoded({ extended: false }), PROVIDERS.click.prepare);
r.post('/click/complete', express.urlencoded({ extended: false }), PROVIDERS.click.complete);
r.get('/order/:token', look, c.info);
r.post('/org', protect, adminOnly, lim, c.forOrg);
r.post('/solo', protect, allow('student'), lim, c.forSolo);
r.post('/client/:id', protect, ownerOnly, lim, c.forClient);
module.exports = r;
