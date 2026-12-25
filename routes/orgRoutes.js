/** Markaz obunasi (rahbar). Yopiq markazda ham ishlaydi: rahbar holatni ko'radi va so'rov yuboradi. */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect, adminOnly } = require('../middleware/auth');
const c = require('../controllers/orgController');
const r = express.Router();
const lim = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => String(req.user._id), validate: false, message: { message: "Ko'p so'rov yuborildi. Keyinroq urinib ko'ring." } });
r.use(protect, adminOnly);
r.get('/', c.me);
r.post('/seats', lim, c.seats);
r.post('/profile', lim, c.profile);
module.exports = r;
