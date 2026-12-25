const jwt = require('jsonwebtoken');
const User = require('../models/User');
const O = require('../lib/org');
const Platform = () => require('../lib/platform'); // aylanma bog'lanish bo'lmasligi uchun kechroq olinadi

/** Yopiq markazda ham ishlaydigan yo'llar: kirish, PIN, profil, markaz holati va joy/to'lov so'rovi */
const OPEN_WHEN_CLOSED = /^\/api\/(auth|org|push|pay)(\/|$)/;

/**
 * 'protect' — so'rov headerida Bearer token borligini va u to'g'riligini tekshiradi.
 * To'g'ri bo'lsa req.user ga to'liq foydalanuvchi hujjatini yozadi va so'rovning QOLGAN QISMINI
 * foydalanuvchining o'z markazi ichida bajaradi (lib/org.js): boshqa markazning yozuvi topilmaydi.
 */
const protect = async (req, res, next) => {
  let user, decoded;
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Avtorizatsiya talab qilinadi (token topilmadi)' });
    }

    decoded = jwt.verify(authHeader.split(' ')[1], process.env.JWT_SECRET);
    // Token bitta vazifa uchun berilgan bo'lsa (masalan, video havolasi), hisobga kirish uchun yaramaydi
    if (decoded.use) return res.status(401).json({ message: 'Token yaroqsiz yoki muddati o\'tgan' });

    // sanasi kelgan muzlatishlar (yangi kunda birinchi so'rovda, keyin 10 daqiqada bir marta)
    user = await O.all(async () => { await require('../lib/pause').sync(); return User.findById(decoded.id); });
    if (!user) return res.status(401).json({ message: 'Foydalanuvchi topilmadi' });
    // Hisobdan hamma qurilmada chiqarilgan bo'lsa (yangi parol, «Hamma joydan chiqish»), eski token ishlamaydi
    if (user.token_from && decoded.iat * 1000 < +user.token_from - 1000) return res.status(401).json({ message: 'Qaytadan kiring' });
  } catch (error) {
    return res.status(401).json({ message: 'Token yaroqsiz yoki muddati o\'tgan' });
  }

  return O.run(O.orgOf(user), async () => {
    try {
      req.user = user;
      req.tokenClaims = decoded;
      const path = req.originalUrl.split('?')[0];
      // Rahbar va administrator: paroldan keyin PIN ham tasdiqlangan bo'lishi shart (token ichida pin: true).
      // PIN o'rnatilmagan yoki tasdiqlanmagan bo'lsa — faqat PIN yo'llari va /me ochiq.
      if ((user.role === 'admin' || user.role === 'administrator') && decoded.pin !== true && !/^\/api\/auth\/(pin\/(set|verify)|me)$/.test(path)) {
        return res.status(403).json({ message: user.pin_hash ? 'PIN kodni kiriting' : "Avval PIN kod o'rnating", pin_required: true, pin_set: !!user.pin_hash });
      }
      // Markaz obunasi tugagan yoki egasi yopgan: hammaga yopiq (ma'lumotlar saqlanadi)
      if (O.cur() !== O.MAIN && !OPEN_WHEN_CLOSED.test(path)) {
        const org = await Platform().getOrg(O.cur());
        if (!org || Platform().stateOf(org).state === 'closed') return res.status(403).json(Platform().closedBody(org || { name: 'Markaz' }, user));
      }
      // Muzlatilgan va arxivdagi o'quvchi faqat ko'ra oladi: vazifa, mock, dars va ulashish yuborilmaydi
      if (user.role === 'student' && ['frozen', 'archived'].includes(user.status) && req.method !== 'GET' && !/^\/api\/(auth|push|events|solo)\//.test(path)) {
        return res.status(403).json(require('./checkSubscription').blockedBody(user));
      }
      // O'rinbosar ustoz: shu kuni tayinlangan guruh(lar) vaqtincha ustoz guruhlariga qo'shiladi (bazaga yozilmaydi)
      if (user.role === 'teacher') {
        const extra = await require('../controllers/substitutionController').activeGroupsFor(user._id).catch(() => []);
        if (extra.length) { user.teacher_groups = [...new Set([...(user.teacher_groups || []), ...extra])]; user.$locals.subGroups = extra; }
      }
      // oxirgi faollik (ota-ona faolligi va ketib qolish xavfi uchun); 10 daqiqada bir marta yoziladi
      const seen = user.last_seen ? user.last_seen.getTime() : 0;
      if (Date.now() - seen > 10 * 60 * 1000) User.updateOne({ _id: user._id }, { $set: { last_seen: new Date() } }).catch(() => {});
    } catch (error) {
      console.error('protect xatosi:', error.message);
      return res.status(500).json({ message: 'Server xatosi' });
    }
    return next();
  });
};

/**
 * 'adminOnly' — faqat role === 'admin' bo'lgan foydalanuvchilarga ruxsat beradi.
 * 'protect' dan KEYIN ishlatilishi shart (req.user allaqachon o'rnatilgan bo'lishi kerak).
 */
const adminOnly = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Bu amal faqat Admin uchun ruxsat etilgan' });
  }
  next();
};

/** Bosh panel: faqat egasi (1-markazning asosiy rahbari) */
const ownerOnly = (req, res, next) => (req.user && req.user.role === 'admin' && req.user.owner === true && O.orgOf(req.user) === O.MAIN ? next() : res.status(403).json({ message: 'Bu bo\'lim faqat egasi uchun' }));

/** Berilgan rollardan biri bo'lsa o'tkazadi: allow('admin','teacher') */
const allow = (...roles) => (req, res, next) => (req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'Bu amal uchun ruxsat yo\'q' }));

/** Ustoz shu o'quvchining guruhini boshqaradimi (admin — hammasini) */
const canManageStudent = (user, student) => !!student && (user.role === 'admin' || (user.role === 'teacher' && !!student.group_name && (user.teacher_groups || []).includes(student.group_name)));

module.exports = { protect, adminOnly, ownerOnly, allow, canManageStudent };
