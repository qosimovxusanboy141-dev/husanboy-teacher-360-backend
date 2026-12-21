const express = require('express');
const router = express.Router();
const { registerStudent, login, changePassword, qrCreate, qrStatus, qrApprove } = require('../controllers/authController');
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
router.post('/qr/create', qrCreate);
router.get('/qr/status/:code', qrStatus);
router.post('/qr/approve', protect, qrApprove);

module.exports = router;
