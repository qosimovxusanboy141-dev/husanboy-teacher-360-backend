const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** O'quvchining vazifa bo'yicha ishi va ustoz bahosi. (task, user) noyob. */
const voice = new mongoose.Schema({ mime: String, data: Buffer, sec: Number }, { _id: false });
const schema = new mongoose.Schema({
  task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['submitted', 'graded', 'returned', 'auto'], default: 'submitted' },
  text: { type: String, default: '', maxlength: 3000 },
  image: { type: String, default: '' },
  voice: { type: voice, default: null },
  submitted_at: { type: Date, default: null },
  late: { type: Boolean, default: false },
  auto_value: { type: Number, default: null }, // course/vocab: ball yoki %
  grade: { type: Number, default: null, min: 1, max: 5 },
  feedback: { type: String, default: '', maxlength: 1000 },
  fb_voice: { type: voice, default: null },
  graded_by: { type: mongoose.Schema.Types.ObjectId, default: null },
  graded_by_name: { type: String, default: '' },
  graded_at: { type: Date, default: null },
}, { timestamps: true });
schema.index({ task: 1, user: 1 }, { unique: true });
schema.index({ user: 1, updatedAt: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('TaskSub', schema);
