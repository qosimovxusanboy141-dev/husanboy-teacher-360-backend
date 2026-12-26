const express = require('express');
const router = express.Router();

const { protect } = require('../middleware/auth');
const checkSubscription = require('../middleware/checkSubscription');
const { getMe, getMyProgress, getLeaderboard } = require('../controllers/studentController');

// /me — bloklangan o'quvchi ham holatini bilishi kerak (checkSubscription YO'Q)
router.get('/me', protect, getMe);

router.get('/progress', protect, getMyProgress);

// Aloqa raqamlari — o'quvchining o'zi yozadi
const contacts = require('../controllers/contactController');
router.get('/contacts', protect, contacts.get);
router.put('/contacts', protect, contacts.save);

router.get('/leaderboard', protect, checkSubscription, getLeaderboard);

const rateLimit = require('express-rate-limit');
const pron = require('../controllers/pronunciationController');
// Gemini kvotasini himoya qilish: o'quvchiga daqiqasiga 12 ta urinish
const pronLimiter = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.user?._id || req.ip), validate: false, message: { message: "Juda tez-tez urinyapsiz. Bir daqiqadan keyin qayta urinib ko'ring." } });
router.post('/pronunciation', protect, checkSubscription, pronLimiter, pron.assessPronunciation);
router.get('/pronunciation/history', protect, checkSubscription, pron.myHistory);
const sched = require('../controllers/scheduleController');
router.get('/schedule', protect, checkSubscription, sched.studentSchedule);
const gc = require('../controllers/gameController');
router.get('/game/profile', protect, checkSubscription, gc.getProfile);
router.get('/game/board', protect, checkSubscription, gc.getBoard);
router.get('/game/list', protect, checkSubscription, gc.listGames);
router.get('/game/words', protect, checkSubscription, gc.getGameWords);
router.post('/game/result', protect, checkSubscription, gc.postResult);
router.get('/game/shop', protect, checkSubscription, gc.getShop);
router.post('/game/buy', protect, checkSubscription, gc.postBuy);
router.post('/game/equip', protect, checkSubscription, gc.postEquip);

const cc = require('../controllers/courseController');
router.get('/course', protect, checkSubscription, cc.getCourse);
router.put('/course', protect, checkSubscription, cc.putCourse);
const dsc = require('../controllers/dayScoreController');
router.post('/day-score', protect, checkSubscription, dsc.postScore);
router.post('/vocab-score', protect, checkSubscription, dsc.postVocab);
router.get('/day-rank', protect, checkSubscription, dsc.getRank);
router.get('/standings', protect, dsc.standings);
const tc = require('../controllers/testController');
router.get('/day-tests', protect, checkSubscription, tc.getTests);
router.put('/day-tests', protect, checkSubscription, tc.putTests);

const kc = require('../controllers/kidsController');
router.get('/kids', protect, checkSubscription, kc.getKids);
router.put('/kids', protect, checkSubscription, kc.putKids);

const fc = require('../controllers/focusController');
const { aiChat } = require('../controllers/aiChatController');
router.get('/focus', protect, fc.getFocus);
router.put('/focus', protect, fc.putFocus);
router.post('/praise/pop', protect, fc.popPraise);
router.post('/ai-chat', protect, aiChat);

module.exports = router;
