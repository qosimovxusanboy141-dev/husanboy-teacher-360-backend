const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { protect } = require('../middleware/auth');
const checkSubscription = require('../middleware/checkSubscription');
const { imageUpload } = require('../lib/imageUpload');
const c = require('../controllers/classController');

/** Admin va ustoz obuna tekshiruvidan o'tkazilmaydi; o'quvchi — odatdagidek (bloklangan bo'lsa 403). Ota-ona bu bo'limga kirmaydi. */
const active = (req, res, next) => {
  if (req.user.role === 'parent') return res.status(403).json({ message: "Bu bo'lim ota-ona uchun emas" });
  return req.user.role === 'admin' || req.user.role === 'teacher' ? next() : checkSubscription(req, res, next);
};
const staffOnly = (req, res, next) => (req.user.role === 'admin' || req.user.role === 'teacher' ? next() : res.status(403).json({ message: 'Faqat ustoz yoki admin' }));

const msgLimiter = rateLimit({ windowMs: 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.user?._id || req.ip), validate: false, message: { message: "Juda tez-tez yozyapsiz. Birozdan keyin urinib ko'ring." } });

router.use(protect, active);
router.get('/roster', c.roster);
router.get('/table', c.resultsTable);
router.post('/avatar', imageUpload('avatar'), c.setAvatar);
router.get('/attendance', c.getAttendance);
router.put('/attendance', staffOnly, c.markAttendance);
router.post('/attendance/bulk', staffOnly, c.markAttendanceBulk);
router.get('/homework', c.listHomework);
router.post('/homework', staffOnly, c.createHomework);
router.delete('/homework/:id', staffOnly, require('../lib/audit').audit('content', "Uy vazifasi o'chirildi", { noTarget: true }), c.deleteHomework);
router.post('/homework/:id/submit', imageUpload('hw'), c.submitHomework);
router.get('/messages', c.listMessages);
router.post('/messages', msgLimiter, c.sendMessage);

module.exports = router;
