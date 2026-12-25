const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/**
 * Vazifa (ustoz yoki rahbar guruhga beradi). Turlar:
 *  course — kurs kuni (ilova o'zi tekshiradi: shu kun natijasi bo'lsa bajarildi)
 *  vocab  — kun lug'at testi (o'zi tekshiradi: shu kun lug'at natijasi 80%+)
 *  written / audio / photo / book / video — o'quvchi topshiradi, ustoz baholaydi
 */
const voice = new mongoose.Schema({ mime: String, data: Buffer, sec: Number }, { _id: false });
const schema = new mongoose.Schema({
  group_name: { type: String, required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, default: '', maxlength: 1500 },
  kind: { type: String, enum: ['course', 'vocab', 'written', 'audio', 'photo', 'book', 'video'], required: true },
  course_day: { type: Number, default: null },
  attach_image: { type: String, default: '' },
  attach_voice: { type: voice, default: null },
  targets: { type: [mongoose.Schema.Types.ObjectId], default: [] }, // bo'sh = butun guruh
  due_at: { type: Date, required: true },
  created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  created_by_name: { type: String, default: '' },
  created_role: { type: String, default: '' },
  reminded: { type: Boolean, default: false },
  settled: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ group_name: 1, due_at: -1 });
schema.index({ settled: 1, due_at: 1 });
schema.plugin(tenant);
module.exports = mongoose.model('Task', schema);
