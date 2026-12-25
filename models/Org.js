const mongoose = require('mongoose');
/**
 * Markaz (mijoz): o'quv markaz, yakka ustoz yoki mustaqil o'quvchilar. Faqat egasi (bosh panel) ochadi va yopadi.
 *  _id: 'main' — birinchi markaz (egasiniki, joy va muddat chegarasi yo'q); 'solo' — mustaqil o'quvchilar (har birining to'lovi alohida);
 *       qolganlari — tasodifiy id. Holati va narxi: lib/platform.js, to'lovlari: models/OrgPay.js
 */
const schema = new mongoose.Schema({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toHexString() },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  kind: { type: String, enum: ['main', 'center', 'teacher', 'solo'], required: true },
  city: { type: String, default: '', maxlength: 60 },
  phone: { type: String, default: null }, // aloqa raqami: "Darslar yopiq" ekranida va chekda chiqadi
  head: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  head_name: { type: String, default: '' },
  seats: { type: Number, default: 0, min: 0, max: 100000 }, // to'langan joy (o'quvchi) soni
  price: { type: Number, default: null }, // shu mijozga kelishilgan narx (bir o'quvchi, bir oy); null — tarif bo'yicha
  paid_until: { type: Date, default: null }, // shu lahzagacha ochiq (kun oxiri, Toshkent)
  trial: { type: Boolean, default: false }, // hali to'lamagan, sinovda
  closed: { type: Boolean, default: false }, // egasi qo'lda yopgan
  closed_at: { type: Date, default: null },
  want_seats: { type: Number, default: null }, // rahbar so'ragan qo'shimcha joy
  want_at: { type: Date, default: null },
  note: { type: String, default: '', maxlength: 300 }, // faqat egasiga ko'rinadi
}, { timestamps: true });
schema.index({ kind: 1 });
schema.index({ paid_until: 1 });
module.exports = mongoose.model('Org', schema);
