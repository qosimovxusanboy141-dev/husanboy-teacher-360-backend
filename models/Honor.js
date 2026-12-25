const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/**
 * Unvon: Kun qahramoni, Guruh yulduzi, Seriya ustasi, Hafta qahramoni, Oy chempioni, Tez o'sgan, Ustoz tanlovi, Qahramonlar zali.
 * Har kuni 21:00 da server o'zi hisoblaydi; unvon `until` gacha (keyingi hisobgacha) ko'rinadi.
 */
const schema = new mongoose.Schema({
  kind: { type: String, enum: ['day_hero', 'group_star', 'streak', 'week_hero', 'month_champ', 'fast_grow', 'teacher_choice', 'hall_of_fame', 'vocab_hero', 'vocab_streak'], required: true },
  track: { type: String, enum: ['main', 'kids'], default: 'main' },
  period: { type: String, required: true }, // '2026-12-20' (kunlik/haftalik/oylik hisob sanasi)
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  user_name: { type: String, default: '' },
  group_name: { type: String, default: '' },
  value: { type: Number, default: 0 },
  note: { type: String, default: '' },
  from: { type: Date, required: true },
  until: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  by_name: { type: String, default: '' },
  revoked: { type: Boolean, default: false },
  auto_key: { type: String }, // tizim bergan unvon: 'tur|dastur|davr|guruh' — bir markazda bir marta; ustoz bergan unvonda bo'lmaydi
}, { timestamps: true });
schema.index({ org: 1, auto_key: 1 }, { unique: true, partialFilterExpression: { auto_key: { $type: 'string' } } });
schema.index({ kind: 1, track: 1, period: 1, group_name: 1 });
schema.index({ until: -1 });
schema.index({ user: 1, createdAt: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('Honor', schema);
