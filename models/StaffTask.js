const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Rahbar ustozlarga beradigan topshiriq (masalan: dars rejasini yuklash) */
const schema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, default: '', maxlength: 1500 },
  due_at: { type: Date, required: true },
  assignees: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  done: { type: [{ _id: false, user: mongoose.Schema.Types.ObjectId, name: String, at: Date, note: String }], default: [] },
  created_by: { type: mongoose.Schema.Types.ObjectId, required: true },
}, { timestamps: true });
schema.index({ assignees: 1, due_at: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('StaffTask', schema);
