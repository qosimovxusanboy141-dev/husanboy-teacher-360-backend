const mongoose = require('mongoose');

/** Davomat: o'quvchi + kun (YYYY-MM-DD, Toshkent kuni) bo'yicha bitta yozuv. */
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: ['present', 'absent', 'late', 'excused'], required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    late_min: { type: Number, default: null, min: 1, max: 120 },
    reason: { type: String, default: '', maxlength: 200 }, // sababli: sabab matni
    parent_state: { type: String, enum: [null, 'pending', 'confirmed', 'denied'], default: null }, // ota-ona tasdig'i
    parent_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    participation: { type: Number, default: null, min: 0, max: 5 }, // darsdagi faollik 0–5
    note: { type: String, default: '', maxlength: 300 }, // ustoz izohi
  },
  { timestamps: true }
);
schema.index({ user: 1, date: 1 }, { unique: true });
schema.index({ date: 1 });

module.exports = mongoose.model('Attendance', schema);
