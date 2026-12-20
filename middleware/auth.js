const jwt = require('jsonwebtoken');
const User = require('../models/User');

/**
 * 'protect' — so'rov headerida Bearer token borligini va u to'g'riligini tekshiradi.
 * To'g'ri bo'lsa req.user ga to'liq foydalanuvchi hujjatini yozadi.
 */
const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Avtorizatsiya talab qilinadi (token topilmadi)' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ message: 'Foydalanuvchi topilmadi' });
    }

    req.user = user;
    req.tokenClaims = decoded;
    // Rahbar va administrator: paroldan keyin PIN ham tasdiqlangan bo'lishi shart (token ichida pin: true).
    // PIN o'rnatilmagan yoki tasdiqlanmagan bo'lsa — faqat PIN yo'llari va /me ochiq.
    if ((user.role === 'admin' || user.role === 'administrator') && decoded.pin !== true) {
      const p = req.originalUrl.split('?')[0];
      if (!/^\/api\/auth\/(pin\/(set|verify)|me)$/.test(p)) {
        return res.status(403).json({ message: user.pin_hash ? 'PIN kodni kiriting' : "Avval PIN kod o'rnating", pin_required: true, pin_set: !!user.pin_hash });
      }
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
    return res.status(401).json({ message: 'Token yaroqsiz yoki muddati o\'tgan' });
  }
  return next();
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

/** Berilgan rollardan biri bo'lsa o'tkazadi: allow('admin','teacher') */
const allow = (...roles) => (req, res, next) => (req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'Bu amal uchun ruxsat yo\'q' }));

/** Ustoz shu o'quvchining guruhini boshqaradimi (admin — hammasini) */
const canManageStudent = (user, student) => !!student && (user.role === 'admin' || (user.role === 'teacher' && !!student.group_name && (user.teacher_groups || []).includes(student.group_name)));

module.exports = { protect, adminOnly, allow, canManageStudent };
