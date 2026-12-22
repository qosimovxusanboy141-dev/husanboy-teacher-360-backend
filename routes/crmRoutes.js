const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const CrmBook = require('../models/CrmBook');
const CrmLead = require('../models/CrmLead');
const User = require('../models/User');
const { protect, adminOnly, allow } = require('../middleware/auth');
const { nextUid } = require('../lib/uid');

const router = express.Router();

const publicLeadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Juda ko'p so'rov yuborildi. Birozdan so'ng qayta urinib ko'ring." },
});

function cleanPhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.length === 9) return '998' + digits;
  return digits;
}

function normNameKey(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || ('book-' + Date.now());
}

// ---------------------------------------------------------------------------
// PUBLIC ENDPOINTS (Main Website: Books Catalog + Lead / Book Order Capture)
// ---------------------------------------------------------------------------

// GET /api/crm/books — Active books catalog with live CEO-managed prices
router.get('/books', async (req, res) => {
  try {
    await CrmBook.ensureSeeded();
    const books = await CrmBook.find({ active: true })
      .sort({ sort_order: 1, createdAt: 1 })
      .select('slug title level part price old_price badge description includes sort_order')
      .lean();
    res.json({ books });
  } catch (err) {
    console.error('CRM public books error:', err.message);
    res.status(500).json({ message: 'Kitoblar ro\'yxatini yuklashda xato' });
  }
});

// POST /api/crm/leads — Public trial lesson or book order submission
router.post('/leads', publicLeadLimiter, async (req, res) => {
  try {
    const b = req.body || {};
    const kind = ['trial', 'book', 'course'].includes(b.kind) ? b.kind : 'trial';
    const name = String(b.name || '').trim().slice(0, 120);
    const phoneDigits = cleanPhone(b.phone);
    if (name.length < 2) return res.status(400).json({ message: 'Ismingizni kiriting' });
    if (phoneDigits.length < 9 || phoneDigits.length > 15) {
      return res.status(400).json({ message: "Telefon raqamni to'g'ri kiriting (+998 ...)" });
    }

    const doc = {
      kind,
      name,
      phone: '+' + phoneDigits,
      age: String(b.age || '').trim().slice(0, 30),
      level: String(b.level || '').trim().slice(0, 50),
      source: String(b.source || 'website').trim().slice(0, 80),
      address: String(b.address || '').trim().slice(0, 240),
      note: String(b.note || '').trim().slice(0, 500),
      status: 'new',
    };

    if (kind === 'book') {
      await CrmBook.ensureSeeded();
      const qty = Math.max(1, Math.min(50, parseInt(b.quantity, 10) || 1));
      const book = b.book_slug ? await CrmBook.findOne({ slug: String(b.book_slug).trim().toLowerCase() }).lean() : null;
      doc.book_slug = book ? book.slug : String(b.book_slug || '').trim().slice(0, 60);
      doc.book_title = book ? book.title : String(b.book_title || 'Kitob to\'plami').trim().slice(0, 140);
      doc.book_price = book ? Number(book.price) : 0;
      doc.quantity = qty;
      doc.total_amount = doc.book_price * qty;
    }

    const created = await CrmLead.create(doc);
    res.status(201).json({ ok: true, id: created._id, message: 'Arizangiz qabul qilindi! Tez orada bog\'lanamiz.' });
  } catch (err) {
    console.error('CRM create lead error:', err.message);
    res.status(500).json({ message: 'Ariza yuborishda xato yuz berdi' });
  }
});

// ---------------------------------------------------------------------------
// PROTECTED CRM STAFF ENDPOINTS (CEO = 'admin', CRM Admin = 'administrator')
// ---------------------------------------------------------------------------

// GET /api/crm/me — Current CRM user role & permissions
router.get('/me', protect, allow('admin', 'administrator'), (req, res) => {
  const isCeo = req.user.role === 'admin';
  res.json({
    user: {
      id: req.user._id,
      uid: req.user.uid,
      full_name: req.user.full_name,
      phone: req.user.phone || '',
      role: req.user.role,
      is_ceo: isCeo,
    },
  });
});

// GET /api/crm/leads — List leads + live stats (CEO & appointed Admins)
router.get('/leads', protect, allow('admin', 'administrator'), async (req, res) => {
  try {
    const filter = {};
    if (req.query.kind && ['trial', 'book', 'course'].includes(req.query.kind)) filter.kind = req.query.kind;
    if (req.query.status && ['new', 'called', 'trial_set', 'enrolled', 'shipped', 'cancelled'].includes(req.query.status)) {
      filter.status = req.query.status;
    }
    const q = String(req.query.q || '').trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { phone: rx }, { book_title: rx }, { level: rx }, { note: rx }, { address: rx }];
    }

    const [leads, allCounts] = await Promise.all([
      CrmLead.find(filter).sort({ createdAt: -1 }).limit(500).lean(),
      CrmLead.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            new_count: { $sum: { $cond: [{ $eq: ['$status', 'new'] }, 1, 0] } },
            trial_count: { $sum: { $cond: [{ $ne: ['$kind', 'book'] }, 1, 0] } },
            book_count: { $sum: { $cond: [{ $eq: ['$kind', 'book'] }, 1, 0] } },
            enrolled_count: { $sum: { $cond: [{ $in: ['$status', ['enrolled', 'shipped']] }, 1, 0] } },
            book_revenue: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$kind', 'book'] }, { $in: ['$status', ['enrolled', 'shipped']] }] },
                  '$total_amount',
                  0,
                ],
              },
            },
            book_pipeline: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$kind', 'book'] }, { $ne: ['$status', 'cancelled'] }] },
                  '$total_amount',
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

    const stats = allCounts[0] || {
      total: 0,
      new_count: 0,
      trial_count: 0,
      book_count: 0,
      enrolled_count: 0,
      book_revenue: 0,
      book_pipeline: 0,
    };
    delete stats._id;

    res.json({ leads, stats, is_ceo: req.user.role === 'admin' });
  } catch (err) {
    console.error('CRM list leads error:', err.message);
    res.status(500).json({ message: 'Arizalarni yuklashda xato' });
  }
});

// PATCH /api/crm/leads/:id — Update lead status/note/address (CEO & appointed Admins)
router.patch('/leads/:id', protect, allow('admin', 'administrator'), async (req, res) => {
  try {
    const b = req.body || {};
    const update = { updated_by_name: req.user.full_name };
    if (b.status && ['new', 'called', 'trial_set', 'enrolled', 'shipped', 'cancelled'].includes(b.status)) {
      update.status = b.status;
    }
    if (b.note !== undefined) update.note = String(b.note || '').trim().slice(0, 1000);
    if (b.address !== undefined) update.address = String(b.address || '').trim().slice(0, 240);
    if (b.level !== undefined) update.level = String(b.level || '').trim().slice(0, 50);

    const updated = await CrmLead.findByIdAndUpdate(req.params.id, { $set: update }, { new: true }).lean();
    if (!updated) return res.status(404).json({ message: 'Ariza topilmadi' });
    res.json({ lead: updated });
  } catch (err) {
    res.status(400).json({ message: 'Arizani yangilashda xato' });
  }
});

// DELETE /api/crm/leads/:id — CEO-ONLY delete lead
router.delete('/leads/:id', protect, adminOnly, async (req, res) => {
  try {
    const deleted = await CrmLead.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Ariza topilmadi' });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ message: 'O\'chirishda xato' });
  }
});

// ---------------------------------------------------------------------------
// CEO-ONLY BOOK PRICING & CATALOG MANAGEMENT
// ---------------------------------------------------------------------------

// GET /api/crm/admin/books — All books (including hidden) for CEO editor
router.get('/admin/books', protect, adminOnly, async (req, res) => {
  try {
    await CrmBook.ensureSeeded();
    const books = await CrmBook.find().sort({ sort_order: 1, createdAt: 1 }).lean();
    res.json({ books });
  } catch (err) {
    res.status(500).json({ message: 'Kitoblarni yuklashda xato' });
  }
});

// POST /api/crm/admin/books — CEO creates a new book
router.post('/admin/books', protect, adminOnly, async (req, res) => {
  try {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 140);
    if (!title) return res.status(400).json({ message: 'Kitob nomini kiriting' });
    const price = Math.max(0, Number(b.price) || 0);
    const old_price = Math.max(0, Number(b.old_price) || 0);
    let slug = slugify(b.slug || title);
    const exists = await CrmBook.exists({ slug });
    if (exists) slug = slug + '-' + Date.now().toString().slice(-4);
    const count = await CrmBook.countDocuments();
    const book = await CrmBook.create({
      slug,
      title,
      level: String(b.level || 'A1').trim().slice(0, 30),
      part: String(b.part || '1-qism').trim().slice(0, 40),
      price,
      old_price,
      badge: String(b.badge || '').trim().slice(0, 40),
      description: String(b.description || '').trim().slice(0, 500),
      includes: String(b.includes || "Darslik + Lug'at daftari + Audio QR").trim().slice(0, 200),
      active: b.active !== false,
      sort_order: Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : count + 1,
      updated_by: req.user._id,
    });
    res.status(201).json({ book });
  } catch (err) {
    res.status(400).json({ message: 'Kitob qo\'shishda xato: ' + err.message });
  }
});

// PATCH /api/crm/admin/books/:id — CEO updates book price/title/badge/active
router.patch('/admin/books/:id', protect, adminOnly, async (req, res) => {
  try {
    const b = req.body || {};
    const update = { updated_by: req.user._id };
    if (b.title !== undefined) update.title = String(b.title).trim().slice(0, 140);
    if (b.level !== undefined) update.level = String(b.level).trim().slice(0, 30);
    if (b.part !== undefined) update.part = String(b.part).trim().slice(0, 40);
    if (b.price !== undefined) update.price = Math.max(0, Number(b.price) || 0);
    if (b.old_price !== undefined) update.old_price = Math.max(0, Number(b.old_price) || 0);
    if (b.badge !== undefined) update.badge = String(b.badge).trim().slice(0, 40);
    if (b.description !== undefined) update.description = String(b.description).trim().slice(0, 500);
    if (b.includes !== undefined) update.includes = String(b.includes).trim().slice(0, 200);
    if (b.active !== undefined) update.active = !!b.active;
    if (b.sort_order !== undefined) update.sort_order = Number(b.sort_order) || 0;

    const book = await CrmBook.findByIdAndUpdate(req.params.id, { $set: update }, { new: true }).lean();
    if (!book) return res.status(404).json({ message: 'Kitob topilmadi' });
    res.json({ book });
  } catch (err) {
    res.status(400).json({ message: 'Kitobni yangilashda xato' });
  }
});

// DELETE /api/crm/admin/books/:id — CEO deletes a book
router.delete('/admin/books/:id', protect, adminOnly, async (req, res) => {
  try {
    const deleted = await CrmBook.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Kitob topilmadi' });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ message: 'Kitobni o\'chirishda xato' });
  }
});

// ---------------------------------------------------------------------------
// CEO-ONLY STAFF / ADMIN APPOINTMENT & MANAGEMENT
// ---------------------------------------------------------------------------

// GET /api/crm/staff — List all CEO-appointed Admins
router.get('/staff', protect, adminOnly, async (req, res) => {
  try {
    const staff = await User.find({ role: 'administrator' })
      .sort({ createdAt: -1 })
      .select('full_name uid phone status role last_seen createdAt pin_hash')
      .lean();
    res.json({
      staff: staff.map((u) => ({
        _id: u._id,
        full_name: u.full_name,
        uid: u.uid,
        phone: u.phone || '',
        status: u.status,
        role: u.role,
        pin_set: !!u.pin_hash,
        last_seen: u.last_seen,
        createdAt: u.createdAt,
      })),
    });
  } catch (err) {
    res.status(500).json({ message: 'Adminlar ro\'yxatini yuklashda xato' });
  }
});

// POST /api/crm/staff — CEO appoints a new CRM Admin
router.post('/staff', protect, adminOnly, async (req, res) => {
  try {
    const b = req.body || {};
    const full_name = String(b.full_name || '').trim().slice(0, 120);
    const phone = cleanPhone(b.phone);
    const password = String(b.password || '').trim();
    const pin = String(b.pin || '').trim();

    if (full_name.length < 2) return res.status(400).json({ message: 'Admin ismini kiriting' });
    if (password.length < 6) return res.status(400).json({ message: 'Parol kamida 6 belgidan iborat bo\'lsin' });
    if (pin && !/^\d{4,6}$/.test(pin)) return res.status(400).json({ message: 'PIN kod 4–6 ta raqamdan iborat bo\'lishi kerak' });

    if (phone) {
      const dup = await User.findOne({ phone }).lean();
      if (dup) return res.status(409).json({ message: 'Bu telefon raqam tizimda allaqachon mavjud' });
    }

    const uid = await nextUid();
    const password_hash = await bcrypt.hash(password, 10);
    const pin_hash = pin ? await bcrypt.hash(pin, 10) : null;

    const user = await User.create({
      full_name,
      name_key: normNameKey(full_name),
      uid,
      phone: phone || undefined,
      password_hash,
      pin_hash,
      role: 'administrator',
      status: 'active',
    });

    res.status(201).json({
      staff: {
        _id: user._id,
        full_name: user.full_name,
        uid: user.uid,
        phone: user.phone || '',
        status: user.status,
        role: user.role,
        pin_set: !!user.pin_hash,
      },
    });
  } catch (err) {
    console.error('CRM appoint admin error:', err.message);
    res.status(400).json({ message: 'Admin tayinlashda xato: ' + err.message });
  }
});

// PATCH /api/crm/staff/:id — CEO updates an Admin (name/phone/status/password/pin)
router.patch('/staff/:id', protect, adminOnly, async (req, res) => {
  try {
    const target = await User.findById(req.params.id);
    if (!target || target.role !== 'administrator') {
      return res.status(404).json({ message: 'Admin topilmadi' });
    }
    const b = req.body || {};
    if (b.full_name !== undefined && String(b.full_name).trim().length >= 2) {
      target.full_name = String(b.full_name).trim().slice(0, 120);
      target.name_key = normNameKey(target.full_name);
    }
    if (b.phone !== undefined) {
      const ph = cleanPhone(b.phone);
      target.phone = ph || undefined;
    }
    if (b.status && ['active', 'blocked'].includes(b.status)) {
      target.status = b.status;
    }
    if (b.password && String(b.password).trim().length >= 6) {
      target.password_hash = await bcrypt.hash(String(b.password).trim(), 10);
    }
    if (b.pin && /^\d{4,6}$/.test(String(b.pin).trim())) {
      target.pin_hash = await bcrypt.hash(String(b.pin).trim(), 10);
      target.pin_fail = 0;
      target.pin_lock_until = null;
    }
    await target.save();
    res.json({
      staff: {
        _id: target._id,
        full_name: target.full_name,
        uid: target.uid,
        phone: target.phone || '',
        status: target.status,
        role: target.role,
        pin_set: !!target.pin_hash,
      },
    });
  } catch (err) {
    res.status(400).json({ message: 'Admin ma\'lumotlarini yangilashda xato' });
  }
});

// DELETE /api/crm/staff/:id — CEO revokes/deletes an appointed Admin
router.delete('/staff/:id', protect, adminOnly, async (req, res) => {
  try {
    const target = await User.findById(req.params.id);
    if (!target || target.role !== 'administrator') {
      return res.status(404).json({ message: 'Admin topilmadi' });
    }
    await User.deleteOne({ _id: target._id });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ message: 'Adminni o\'chirishda xato' });
  }
});

module.exports = router;
