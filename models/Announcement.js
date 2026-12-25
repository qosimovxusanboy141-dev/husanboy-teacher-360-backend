const mongoose = require('mongoose');
const { tenant } = require('../lib/org');

/**
 * E'lon (rahbar yoki ustoz beradi).
 * Ustoz e'loni: rahbar tasdiqlasa darhol, aks holda yaratilgandan 30 daqiqa o'tib o'zi chiqadi (rad etilmagan bo'lsa).
 */
const schema = new mongoose.Schema(
  {
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    author_role: { type: String, enum: ['admin', 'teacher'], required: true },
    author_name: { type: String, default: '' },
    title: { type: String, required: true, trim: true, maxlength: 60 },
    body: { type: String, default: '', trim: true, maxlength: 1500 },
    kind: { type: String, enum: ['event', 'exam', 'holiday', 'important', 'news'], default: 'news' },
    image: { type: String, default: '' }, // kichik data:image/... (telefonda siqilgan)
    audience: { type: String, enum: ['students', 'parents', 'both'], default: 'both' },
    groups: { type: [String], default: [] }, // bo'sh = hamma guruhlar
    starts_at: { type: Date, required: true },
    ends_at: { type: Date, required: true },
    link: { type: String, default: '' },
    link_label: { type: String, default: '', maxlength: 30 },
    pinned: { type: Boolean, default: false },
    rsvp: { type: Boolean, default: false },
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'stopped'], default: 'pending' },
    auto_at: { type: Date, default: null }, // ustoz e'loni shu vaqtda o'zi chiqadi
    decided_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decided_at: { type: Date, default: null },
    views: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    going: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  },
  { timestamps: true }
);
schema.index({ status: 1, starts_at: 1, ends_at: 1 });
schema.index({ author: 1, createdAt: -1 });

schema.plugin(tenant);
module.exports = mongoose.model('Announcement', schema);
