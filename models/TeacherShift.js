const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Ustoz davomati: bir guruhning bir kunlik darsi — keldi / boshladi / tugatdi (server vaqti). */
const schema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  teacher_name: { type: String, default: '' },
  group: { type: String, required: true },
  date: { type: String, required: true }, // YYYY-MM-DD (Toshkent)
  planned: { type: String, default: '' }, // jadvaldagi boshlanish soati "15:00"
  planned_minutes: { type: Number, default: 90 },
  arrived_at: Date,
  started_at: Date,
  ended_at: Date,
  auto_closed: { type: Boolean, default: false },
  substitute: { type: Boolean, default: false }, // o'rinbosar ustoz o'tgan dars
}, { timestamps: true });
schema.index({ org: 1, group: 1, date: 1 }, { unique: true });
schema.index({ teacher: 1, date: -1 });
schema.index({ date: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('TeacherShift', schema);
