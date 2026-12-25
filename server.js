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
app.use(require('./lib/forward').realIp);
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
app.use('/api/mocks', require('./routes/mockRoutes'));
app.use('/api/billing', require('./routes/billingRoutes'));
app.use('/api/pause', require('./routes/pauseRoutes'));
app.use('/api/owner', require('./routes/ownerRoutes'));
app.use('/api/org', require('./routes/orgRoutes'));
app.use('/api/solo', require('./routes/soloRoutes'));
app.use('/api/pay', require('./routes/payRoutes'));
app.get('/pay/:token', require('./controllers/payController').page);
app.get('/api/public/info', require('./controllers/publicController').info);
app.post('/api/public/request', rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { message: "Ko'p ariza yuborildi. Keyinroq urinib ko'ring." } }), require('./controllers/publicController').request);
app.get('/api/public/kitob', require('./controllers/publicController').kitob);
app.post('/api/public/kitob', rateLimit({ windowMs: 60 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { message: "Ko'p urinish bo'ldi. Keyinroq urinib ko'ring." } }), require('./controllers/publicController').kitobSave);
app.use('/api/shifts', require('./routes/shiftRoutes'));
app.use('/api/subs', require('./routes/substitutionRoutes'));
app.use('/api/leads', require('./routes/leadRoutes'));
app.use('/api/crm', require('./routes/crmRoutes'));
app.use('/api/push', require('./routes/pushRoutes'));
app.use('/api/honors', require('./routes/honorRoutes'));
app.use('/api/feed', require('./routes/feedRoutes'));
app.use('/api/live', require('./routes/liveRoutes'));
app.use('/api/tasks', require('./routes/taskRoutes'));
// Saytdagi ilova (/app/) va QR havolalari: /k/<kalit> — bir martalik kirish, /q/<kod> — kompyuter ekranidagi kod
require('./lib/webApp').mount(app);
app.get('/k/:key', (req, res) => res.redirect(302, `/app/#k=${encodeURIComponent(req.params.key)}`));
app.get('/q/:code', (req, res) => res.redirect(302, `/app/#q=${encodeURIComponent(req.params.code)}`));

app.get('/api/passport/:id', require('./middleware/auth').protect, require('./controllers/passportController').passport);

// Sayt (public/site): bosh sahifa, kitoblar, arizalar. Papka bo'lmasa — oddiy "ishlayapti" javobi.
const siteDir = require('path').resolve(process.env.SITE_DIR || require('path').join(pagesDir, 'site'));
// Kitoblarga bosilgan QR shu manzilni ochadi: O'ZGARTIRILMAYDI
app.get('/kitob', (req, res, next) => (req.path === '/kitob' ? res.set('Cache-Control', 'public, max-age=300').sendFile(require('path').join(siteDir, 'kitob.html'), (e) => e && !res.headersSent && next()) : res.redirect(301, '/kitob')));
app.use(express.static(siteDir, { index: 'index.html', dotfiles: 'ignore', setHeaders: (r, p) => r.setHeader('Cache-Control', /\.(html|xml|txt)$/.test(p) ? 'public, max-age=300' : 'public, max-age=86400') }));
app.get('/', (req, res) => res.json({ status: 'ok', message: 'Husanboy Teacher serveri ishlayapti' }));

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

if (require.main === module && process.env.FORWARD_TO) {
  require('./lib/forward').forward(process.env.FORWARD_TO, PORT);
  console.log(`Yangi serverga o'tkazilmoqda: ${process.env.FORWARD_TO}`);
} else if (require.main === module) {
  connectDB().then(async () => {
    // Markazlar: 1-markaz yozuvi, eski ma'lumotlarga markaz belgisi, indekslar (takror ishlasa zarar yo'q)
    await require('./lib/platform').boot().then((n) => { if (n) console.log(`1-markazga biriktirildi: ${n} ta yozuv`); }).catch((e) => console.error('markazlar:', e.message));
    // BIND_HOST=127.0.0.1 — o'z serverimizda faqat nginx orqali kiriladi (Render'da yozilmaydi)
    const srv = app.listen(PORT, process.env.BIND_HOST || undefined, () => console.log(`Server ${PORT}-portda ishga tushdi`));
    process.on('SIGTERM', () => { srv.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); }); // qayta ishga tushganda boshlangan so'rovlar tugab oladi
    require('./lib/org').all(() => require('./lib/uid').ensureUids()).then((n) => { if (n) console.log(`ID raqam berildi: ${n} ta`); }).catch((e) => console.error('ID raqamlar:', e.message));
    const load = () => { require('./lib/billing').loadBilling().catch(() => {}); require('./lib/platform').loadPlatform().catch(() => {}); };
    load(); setInterval(load, 5 * 60 * 1000).unref();
    // Ichki taymerlar (server uyg'oq bo'lsa). Uxlab qolsa — tashqi cron /api/telegram/cron ni chaqiradi.
    require('./lib/ticks').start();
    if (process.env.TELEGRAM_BOT_TOKEN) {
      const bot = require('./routes/telegramRoutes').buildBot();
      setInterval(() => bot.runCheck().catch((e) => console.error('telegram taymer:', e.message)), 10 * 60 * 1000).unref();
    }
  });
}

module.exports = app;
