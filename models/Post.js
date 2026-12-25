const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Yutuqlar lentasi: o'quvchi o'zi tanlab ulashgan, tizim yaratgan natija kartasi. Izoh yo'q, faqat tayyor reaksiyalar. */
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  user_name: { type: String, default: '' },
  group_name: { type: String, default: '' },
  track: { type: String, enum: ['main', 'kids'], default: 'main' },
  key: { type: String, required: true },
  kind: { type: String, required: true }, // day_result, mock, level_exam, multilevel, exam, level_done, streak, book, honor, kids_day
  title: { type: String, default: '' },
  sub: { type: String, default: '' },
  value: { type: Number, default: 0 },
  unit: { type: String, default: '' },
  level: { type: String, default: '' },
  at: { type: Date, default: Date.now }, // natija sanasi
  stats: { type: [{ _id: false, label: String, value: String }], default: [] }, // batafsil natijalar (sertifikatdagi qutilar)
  reactions: { type: [{ _id: false, u: mongoose.Schema.Types.ObjectId, r: String }], default: [] },
  hidden: { type: Boolean, default: false },
  hidden_by: { type: mongoose.Schema.Types.ObjectId, default: null },
}, { timestamps: true });
schema.index({ user: 1, key: 1 }, { unique: true });
schema.index({ hidden: 1, createdAt: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('Post', schema);
