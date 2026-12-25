const mongoose = require('mongoose');
const { tenant } = require('../lib/org');

/**
 * Voqea (bildirishnoma). Har muhim harakat shu yerga yoziladi.
 *  to      — kimlarga ko'rinadi (o'quvchi, ota-ona, ustoz). Rahbar (admin) HAMMASINI ko'radi.
 *  twin    — boshqa voqeaning qisqa nusxasi (masalan ustoz uchun to'lovsiz matn): rahbar ro'yxatida ikkinchi marta chiqmaydi
 *  key     — takrorlanmaslik uchun (masalan davomat: att:<o'quvchi>:<sana> — o'zgarsa yangilanadi)
 */
const schema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warn', 'critical'], default: 'info' },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actor_name: { type: String, default: '' },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    student_name: { type: String, default: '' },
    group: { type: String, default: null },
    title: { type: String, required: true, maxlength: 140 },
    body: { type: String, default: '', maxlength: 600 },
    data: { type: mongoose.Schema.Types.Mixed, default: null },
    to: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    read_by: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    key: { type: String, default: undefined },
    twin: { type: Boolean, default: undefined },
  },
  { timestamps: true }
);
schema.index({ to: 1, createdAt: -1 });
schema.index({ student: 1, createdAt: -1 });
schema.index({ org: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 200 * 24 * 3600 }); // ~6,5 oydan keyin o'chadi

schema.plugin(tenant);
module.exports = mongoose.model('Event', schema);
