const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Ustoz/rahbarning saqlangan vazifa shabloni */
const schema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true, maxlength: 120 },
  description: { type: String, default: '', maxlength: 1500 },
  kind: { type: String, required: true },
}, { timestamps: true });
schema.index({ owner: 1, createdAt: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('TaskTemplate', schema);
