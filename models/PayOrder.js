const mongoose = require('mongoose');
/**
 * Onlayn to'lov buyurtmasi (raqami no — Payme/Click ga shu boradi) va to'lov tizimi tranzaksiyalari.
 * Buyurtma narxi yaratilgan paytda belgilanadi; 3 kun ichida to'lanmasa eskiradi.
 */
const order = new mongoose.Schema({
  no: { type: Number, required: true, unique: true },
  token: { type: String, required: true, unique: true }, // to'lov sahifasi havolasi: /pay/<token>
  kind: { type: String, enum: ['org', 'solo'], required: true },
  org: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  title: { type: String, required: true }, // "Nihol: 80 joy, 30 kun"
  mode: { type: String, enum: ['period', 'seats'], default: 'period' },
  seats: { type: Number, default: 1 },
  days: { type: Number, required: true },
  amount: { type: Number, required: true, min: 1 }, // so'm
  promo: { type: Boolean, default: false }, // kitob chegirmasi bilan (birinchi oy)
  state: { type: String, enum: ['new', 'paid', 'cancelled'], default: 'new' },
  provider: { type: String, default: '' },
  paid_at: { type: Date, default: null },
  applied: { type: Boolean, default: false }, // muddat ochildi (pul kelib, ochilmay qolsa — egasiga xabar boradi)
  expires_at: { type: Date, required: true },
}, { timestamps: true });
order.index({ org: 1, createdAt: -1 });
order.index({ user: 1, createdAt: -1 });

const tx = new mongoose.Schema({
  provider: { type: String, required: true },
  ext_id: { type: String, required: true }, // to'lov tizimidagi raqam
  order: { type: Number, required: true },
  amount: { type: Number, required: true }, // so'm
  state: { type: Number, default: 1 }, // 1 yaratildi, 2 to'landi, -1 bekor, -2 to'lovdan keyin bekor
  time: { type: Number, default: 0 }, // to'lov tizimidagi vaqt (ms)
  create_time: { type: Number, default: 0 }, perform_time: { type: Number, default: 0 }, cancel_time: { type: Number, default: 0 },
  reason: { type: Number, default: null },
}, { timestamps: true });
tx.index({ provider: 1, ext_id: 1 }, { unique: true });
tx.index({ order: 1 });
module.exports = { PayOrder: mongoose.model('PayOrder', order), PayTx: mongoose.model('PayTx', tx) };
