const express = require('express');
const { protect, allow, adminOnly } = require('../middleware/auth');
const c = require('../controllers/lessonScheduleController');
const r = express.Router();
r.use(protect);
r.get('/', c.list);
r.post('/change', allow('admin', 'teacher'), require('../lib/audit').audit('schedule', "Dars jadvali o'zgartirildi", { note: (q) => `${q.body.group}: ${q.body.kind} ${q.body.date}${q.body.to_date ? ' → ' + q.body.to_date : ''}${q.body.reason ? ' (' + q.body.reason + ')' : ''}` }), c.change);
r.patch('/week', adminOnly, require('../lib/audit').audit('schedule', 'Haftalik dars kunlari o\'zgartirildi'), c.week);
module.exports = r;
