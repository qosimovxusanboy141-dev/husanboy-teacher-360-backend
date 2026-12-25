const express = require('express');
const router = express.Router();
const { registerStudent, login, changePassword } = require('../controllers/authController');
const Q = require('../controllers/qrController');
const { protect } = require('../middleware/auth');

router.get('/groups', require('../controllers/groupController').publicGroups);
router.post('/register', registerStudent);
router.post('/login', login);
router.post('/parent-register', require('../controllers/staffController').parentRegister);
router.post('/change-password', protect, require('../lib/audit').audit('password', "Parol o'zgartirildi", { self: true }), changePassword);
router.post('/delete-account', protect, require('../lib/audit').audit('account', "Hisob o'chirildi (o'zi)", { self: true }), require('../controllers/accountController').deleteAccount);
const S = require('../controllers/setupController');
const rateLimit = require('express-rate-limit');
const setupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { message: "Ko'p urinish. 1 soatdan keyin qayta urinib ko'ring." } });
const pinLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { message: "Ko'p urinish. Bir daqiqa kuting." } });
router.get('/setup-status', S.setupStatus);
router.post('/setup', setupLimiter, S.setup);
router.get('/me', protect, S.me);
router.post('/profile', protect, require('../lib/audit').audit('account', "Ism o'zgartirildi", { self: true, note: (r) => r.body.full_name }), S.profile);
router.post('/pin/set', protect, pinLimiter, S.pinSet);
router.post('/pin/verify', protect, pinLimiter, S.pinVerify);
// Sayt uchun QR bilan kirish (controllers/qrController.js)
const qrLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { message: "Ko'p urinish. Bir daqiqa kuting." } });
router.post('/qr/create', qrLimiter, Q.create);
router.get('/qr/status/:code', Q.status);
router.get('/qr/look/:code', protect, qrLimiter, Q.look);
router.post('/qr/approve', protect, qrLimiter, Q.approve);
router.post('/qr/link', protect, qrLimiter, Q.link);
router.post('/qr/handoff', protect, qrLimiter, Q.handoff);
router.post('/qr/peek', qrLimiter, Q.peek);
router.post('/qr/use', qrLimiter, Q.use);
router.post('/web-session', protect, Q.webSession);
router.post('/web-logout', Q.webLogout);

module.exports = router;
