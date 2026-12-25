const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** O'rinbosar ustoz: guruhni belgilangan kunlarda boshqa ustoz o'tadi (jurnal, doska, davomat tugmalari shu kunlari unga ochiladi). */
const schema = new mongoose.Schema({
  group: { type: String, required: true },
  from: { type: String, required: true }, // YYYY-MM-DD
  to: { type: String, required: true },
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  teacher_name: { type: String, default: '' },
  regular_name: { type: String, default: '' },
  reason: { type: String, default: '' },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  by_name: { type: String, default: '' },
  cancelled: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ group: 1, from: 1, to: 1 });
schema.index({ teacher: 1, to: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('Substitution', schema);
