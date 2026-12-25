const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Qabul: yangi o'quvchi arizasi (lid) va uning yo'li — Yangi → Qo'ng'iroq → Sinov darsi → Keldi/Kelmadi → Yozildi/Yozilmadi */
const STATUSES = ['new', 'called', 'trial', 'came', 'noshow', 'enrolled', 'lost'];
const SOURCES = ['instagram', 'telegram', 'tanish', 'banner', 'boshqa'];
const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, required: true },
  age: { type: Number, default: null },
  level: { type: String, default: '' },
  source: { type: String, enum: SOURCES, default: 'boshqa' },
  note: { type: String, default: '' },
  status: { type: String, enum: STATUSES, default: 'new', index: true },
  trial_date: { type: String, default: '' },
  trial_time: { type: String, default: '' },
  trial_group: { type: String, default: '' },
  lost_reason: { type: String, default: '' },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  history: [{ at: { type: Date, default: Date.now }, status: String, by_name: String, note: String }],
  created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
schema.index({ createdAt: -1 });
schema.index({ phone: 1 });
schema.plugin(tenant);
module.exports = mongoose.model('Lead', schema);
module.exports.STATUSES = STATUSES;
module.exports.SOURCES = SOURCES;
