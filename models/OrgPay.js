const mongoose = require('mongoose');
/** Mijozning egasiga to'lovi (kassa). Bekor qilingani o'chmaydi: cancelled belgisi qo'yiladi. */
const schema = new mongoose.Schema({
  org: { type: String, required: true },
  org_name: { type: String, default: '' },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // mustaqil o'quvchi to'lovi bo'lsa
  user_name: { type: String, default: '' },
  seats: { type: Number, default: 0 },
  days: { type: Number, required: true },
  price: { type: Number, default: 0 },
  amount: { type: Number, required: true, min: 0 },
  method: { type: String, enum: ['cash', 'card', 'bank', 'online'], required: true },
  from: { type: Date, required: true },
  until: { type: Date, required: true },
  prev: { type: mongoose.Schema.Types.Mixed, default: null }, // bekor qilinsa qaytariladigan holat
  promo: { type: Boolean, default: false }, // kitob chegirmasi bilan
  order: { type: Number, default: null }, // onlayn buyurtma raqami
  provider: { type: String, default: '' },
  note: { type: String, default: '', maxlength: 200 },
  by_name: { type: String, default: '' },
  cancelled: { type: Boolean, default: false },
  cancelled_at: { type: Date, default: null },
}, { timestamps: true });
schema.index({ org: 1, createdAt: -1 });
schema.index({ createdAt: -1 });
schema.index({ order: 1 }, { unique: true, partialFilterExpression: { order: { $type: 'number' } } });
module.exports = mongoose.model('OrgPay', schema);
