const mongoose = require('mongoose');
/** Ariza: markaz yoki yakka ustoz ilovani so'ragan, kitob buyurtmasi (book), yoki sinovi tugagan o'quvchi (solo: necha oy olmoqchi). Faqat egasi ko'radi. */
const schema = new mongoose.Schema({
  kind: { type: String, enum: ['center', 'teacher', 'book', 'solo'], required: true },
  name: { type: String, required: true, maxlength: 120 }, // markaz nomi (ustozda — ismi, kitobda — qaysi kitoblar)
  person: { type: String, default: '', maxlength: 60 },
  phone: { type: String, required: true },
  city: { type: String, default: '', maxlength: 60 },
  students: { type: Number, default: null },
  months: { type: Number, default: null }, // solo: necha oyga olmoqchi
  when: { type: String, default: '', maxlength: 20 }, // qachon qo'ng'iroq qilish qulay
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // solo: qaysi hisob
  note: { type: String, default: '', maxlength: 300 },
  status: { type: String, enum: ['new', 'called', 'opened', 'closed'], default: 'new' },
  org: { type: String, default: null }, // ochilgan bo'lsa markaz id si
}, { timestamps: true });
schema.index({ status: 1, createdAt: -1 });
module.exports = mongoose.model('OrgRequest', schema);
