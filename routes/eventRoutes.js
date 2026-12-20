const express = require('express');
const { protect } = require('../middleware/auth');
const c = require('../controllers/eventController');
const r = express.Router();
r.use(protect);
r.get('/', c.list);
r.get('/count', c.count);
r.post('/read', c.markRead);
module.exports = r;
