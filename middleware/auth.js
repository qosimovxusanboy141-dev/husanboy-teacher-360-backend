const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Tezkor burst-kesh (production): bir ekran ochilganda keladigan 8-12 ta parallel GET so'rovda
// bazaga 12 marta emas, 1 marta boradi; har qanday o'zgartiruvchi (POST/PUT/PATCH/DELETE) so'rovda tozalanadi.
const USER_TTL_MS = 8000;
const userCache = new Map(); // id -> { doc, exp, inflight }
function clearUserCache() { userCache.clear(); }

async function loadAuthUser(id, method) {
  if (process.env.NODE_ENV !== 'production') return User.findById(id);
  const key = String(id);
  if (method !== 'GET') {
    clearUserCache();
    return User.findById(id);
  }
  const now = Date.now();
  const hit = userCache.get(key);
  if (hit && hit.doc && hit.exp > now) return hit.doc;
  if (hit && hit.inflight) return hit.inflight;
  const inflight = User.findById(id).then((doc) => {
    if (doc) {
      if (userCache.size > 500) userCache.clear();
      userCache.set(key, { doc, exp: Date.now() + USER_TTL_MS, inflight: null });
    } else {
      userCache.delete(key);
    }
    return doc;
  }).catch((err) => { userCache.delete(key); throw err; });
  userCache.set(key, { doc: null, exp: 0, inflight });
  return inflight;
}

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

    const user = await loadAuthUser(decoded.id, req.method);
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
