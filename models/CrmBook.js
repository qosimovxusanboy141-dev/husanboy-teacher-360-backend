const mongoose = require('mongoose');

const crmBookSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    level: { type: String, required: true, trim: true, default: 'A1' },
    part: { type: String, trim: true, default: '1-qism' },
    price: { type: Number, required: true, min: 0, max: 1e9, default: 150000 },
    old_price: { type: Number, min: 0, max: 1e9, default: 0 },
    badge: { type: String, trim: true, maxlength: 40, default: '' },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    includes: { type: String, trim: true, maxlength: 200, default: "Asosiy darslik + Lug'at daftari + Audio QR" },
    active: { type: Boolean, default: true },
    sort_order: { type: Number, default: 0 },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

crmBookSchema.index({ active: 1, sort_order: 1 });

const DEFAULT_BOOKS = [
  { slug: 'a1-1', title: "A1 Beginner — 1-qism", level: 'A1', part: '1-qism', price: 150000, badge: 'Eng ommabop', description: "Ingliz tilini noldan boshlovchilar uchun 1–45 kunlik tizimli darslik va lug'at daftari.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 1 },
  { slug: 'a1-2', title: "A1 Beginner — 2-qism", level: 'A1', part: '2-qism', price: 150000, badge: '', description: "A1 bosqichining 46–90 kunlik to'liq grammatika, mashq va so'zlashuv to'plami.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 2 },
  { slug: 'a2-1', title: "A2 Elementary — 1-qism", level: 'A2', part: '1-qism', price: 150000, badge: '', description: "Kundalik erkin muloqot va asosiy zamonlar uchun 91–135 kunlik o'quv qo'llanma.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 3 },
  { slug: 'a2-2', title: "A2 Elementary — 2-qism", level: 'A2', part: '2-qism', price: 150000, badge: '', description: "A2 darajasini yakunlovchi 136–180 kunlik reading, writing va speaking darsligi.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 4 },
  { slug: 'b1-1', title: "B1 Intermediate — 1-qism", level: 'B1', part: '1-qism', price: 150000, badge: 'Tavsiya etiladi', description: "O'rta darajada ravon gapirish va Multilevel poydevori uchun 181–225 kunlik kitob.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 5 },
  { slug: 'b1-2', title: "B1 Intermediate — 2-qism", level: 'B1', part: '2-qism', price: 150000, badge: '', description: "B1 darajasini mustahkamlovchi 226–270 kunlik matnlar, insholar va testlar to'plami.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 6 },
  { slug: 'b2-1', title: "B2 Upper-Intermediate — 1-qism", level: 'B2', part: '1-qism', price: 150000, badge: 'IELTS / CEFR', description: "CEFR B2 va IELTS 7.0+ darajaga tayyorlovchi 271–315 kunlik akademik darslik.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 7 },
  { slug: 'b2-2', title: "B2 Upper-Intermediate — 2-qism", level: 'B2', part: '2-qism', price: 150000, badge: 'Final bosqich', description: "360 kunlik dasturni yakunlovchi 316–360 kunlik professional imtihon to'plami.", includes: "Darslik + Lug'at daftari + Audio QR", sort_order: 8 },
];

crmBookSchema.statics.ensureSeeded = async function () {
  const count = await this.countDocuments();
  if (count === 0) {
    await this.insertMany(DEFAULT_BOOKS);
  }
};

module.exports = mongoose.model('CrmBook', crmBookSchema);
