require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const compression = require('compression');
const connectDB = require('./config/db');

const authRoutes = require('./routes/authRoutes');
const studentRoutes = require('./routes/studentRoutes');
const adminRoutes = require('./routes/adminRoutes');
const classRoutes = require('./routes/classRoutes');
const { UPLOAD_DIR, serveImage } = require('./lib/imageUpload');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error('JWT_SECRET .env faylida yo\'q yoki juda qisqa (kamida 16 belgi)');
  process.exit(1);
}

const app = express();

// Render/Railway kabi proxy ortida to'g'ri IP uchun
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); next(); });

app.use(compression()); // JSON javoblarni siqadi: sekin mobil internetda tezroq
// CORS: ALLOWED_ORIGINS (vergul bilan) berilsa, faqat o'sha manzillar + ilova (Capacitor) ruxsat oladi.
// Berilmasa — avvalgidek hammaga ochiq (eski sozlama buzilmasin), lekin ogohlantirish chiqadi.
const ALLOWED = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const APP_ORIGINS = ['capacitor://localhost', 'https://localhost', 'http://localhost', 'ionic://localhost'];
if (!ALLOWED.length && process.env.NODE_ENV === 'production') console.warn("DIQQAT: ALLOWED_ORIGINS berilmagan — CORS hammaga ochiq");
app.use(cors(ALLOWED.length ? { origin: (origin, cb) => cb(null, !origin || APP_ORIGINS.includes(origin) || ALLOWED.includes(origin)) } : {}));
// Talaffuz audiosi base64 (~2 MB gacha) — faqat shu marshrut katta tanani qabul qiladi
app.use('/api/student/pronunciation', express.json({ limit: '3mb' }));
app.use('/api/tasks', express.json({ limit: '3mb' }));
app.use(express.json({ limit: '2mb' }));

// Parol tanlab urinishdan himoya: bir IP dan 15 daqiqada 30 ta MUVAFFAQIYATSIZ urinish.
// Muvaffaqiyatli kirishlar sanalmaydi — maktabda hamma bola bitta WiFi (bitta IP) dan kirsa ham bloklanmaydi.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Juda ko'p urinish. Birozdan so'ng qayta urinib ko'ring." },
});

// Ommaviy soxta ro'yxatdan o'tishdan himoya: bir IP dan soatiga 100 ta (maktabda 30-40 bola bir vaqtda ro'yxatdan o'tsa ham yetadi)
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Bu tarmoqdan juda ko'p ro'yxatdan o'tish urinishi bo'ldi. Keyinroq urinib ko'ring yoki o'qituvchiga murojaat qiling." },
});
app.use('/api/auth/register', registerLimiter);
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/class', classRoutes);
// Yuklangan rasmlar (avatar, uy vazifasi). Nomlar tasodifiy; faqat rasm baytlari qabul qilinadi.
// Maxfiylik siyosati va hisobni o'chirish sahifalari (Play Market uchun ochiq manzil)
const pagesDir = require('path').join(__dirname, 'public');
app.get('/privacy', (req, res) => res.sendFile(require('path').join(pagesDir, 'privacy.html')));
app.get('/delete-account', (req, res) => res.sendFile(require('path').join(pagesDir, 'delete-account.html')));
app.get('/uploads/:name', serveImage);
app.use('/uploads', express.static(UPLOAD_DIR, { index: false, dotfiles: 'deny', maxAge: '7d', setHeaders: (r) => r.setHeader('X-Content-Type-Options', 'nosniff') }));
app.use('/api/telegram', require('./routes/telegramRoutes').makeRouter());
app.use('/api/admin', adminRoutes);
const staffR = require('./routes/staffRoutes');
app.use('/api/staff', staffR.staff);
app.use('/api/parent', staffR.parent);
app.use('/api/ann', require('./routes/announcementRoutes'));
app.use('/api/events', require('./routes/eventRoutes'));
app.use('/api/journal', require('./routes/journalRoutes'));
app.use('/api/bc', require('./routes/broadcastRoutes'));
app.use('/api/analytics', require('./routes/analyticsRoutes'));
app.use('/api/schedule', require('./routes/scheduleRoutes'));
app.use('/api/bookhw', require('./routes/bookHomeworkRoutes'));
app.use('/api/exams', require('./routes/examRoutes'));
app.use('/api/billing', require('./routes/billingRoutes'));
app.use('/api/shifts', require('./routes/shiftRoutes'));
app.use('/api/subs', require('./routes/substitutionRoutes'));
app.use('/api/leads', require('./routes/leadRoutes'));
app.use('/api/crm', require('./routes/crmRoutes'));
app.use('/api/push', require('./routes/pushRoutes'));
app.use('/api/honors', require('./routes/honorRoutes'));
app.use('/api/feed', require('./routes/feedRoutes'));
app.use('/api/live', require('./routes/liveRoutes'));
app.use('/api/tasks', require('./routes/taskRoutes'));
app.get('/api/passport/:id', require('./middleware/auth').protect, require('./controllers/passportController').passport);

app.get('/', (req, res) => res.json({ status: 'ok', message: 'Kids English Backend ishlayapti' }));

app.use((req, res) => res.status(404).json({ message: 'Marshrut topilmadi' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = Number(err.status || err.statusCode) || 500;
  if (status >= 500) console.error('Kutilmagan xato:', err);
  const msg = err.type === 'entity.too.large' ? "Ma'lumot juda katta" : err.type === 'entity.parse.failed' ? "Ma'lumot formati noto'g'ri" : status < 500 ? (err.expose ? err.message : "So'rov noto'g'ri") : 'Server xatosi';
  if (res.headersSent) return;
  res.status(status).json({ message: msg });
});

const PORT = process.env.PORT || 5000;

if (require.main === module) {
  connectDB().then(() => {
    app.listen(PORT, () => console.log(`Server ${PORT}-portda ishga tushdi`));
    require('./lib/uid').ensureUids().then((n) => { if (n) console.log(`ID raqam berildi: ${n} ta`); }).catch((e) => console.error('ID raqamlar:', e.message));
    const lb = () => require('./lib/billing').loadBilling().catch(() => {});
    lb(); setInterval(lb, 5 * 60 * 1000).unref();
    // Ustoz davomati: kelmagan ustoz haqida ogohlantirish va unutilgan darsni avtomatik yopish
    setInterval(() => require('./controllers/shiftController').shiftTick().catch((e) => console.error('ustoz davomati:', e.message)), 5 * 60 * 1000).unref();
    // Ichki taymer (server uyg'oq bo'lsa). Uxlab qolsa — tashqi cron /api/telegram/cron ni chaqiradi.
    // Ogohlantirish qoidalari (risk, to'lov, jurnal) — har 15 daqiqada (uxlasa: tashqi cron yoki birinchi so'rovda)
    setInterval(() => require('./lib/eventRules').runRules().catch((e) => console.error('qoidalar:', e.message)), 15 * 60 * 1000).unref();
    setInterval(() => require('./lib/reports').runReports().catch((e) => console.error('hisobotlar:', e.message)), 10 * 60 * 1000).unref();
    setInterval(() => require('./controllers/liveController').liveTick().catch((e) => console.error('onlayn:', e.message)), 5 * 60 * 1000).unref();
    setInterval(() => require('./controllers/taskController').taskTick().catch((e) => console.error('vazifalar:', e.message)), 10 * 60 * 1000).unref();
    if (process.env.TELEGRAM_BOT_TOKEN) {
      const bot = require('./routes/telegramRoutes').buildBot();
      setInterval(() => bot.runCheck().catch((e) => console.error('telegram taymer:', e.message)), 10 * 60 * 1000).unref();
    }
  });
}

module.exports = app;
