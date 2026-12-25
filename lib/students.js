/** O'quvchi hisobini markaz ochadi: ID raqam + parol tizim tomonidan beriladi, ota-ona kodi ham yaratiladi. */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const ParentCode = require('../models/ParentCode');
const { LEVELS } = require('../config/curriculum');
const { LEVEL_START } = require('./migrate360');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const genPassword = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');

async function newParentCode(studentId, byId) {
  for (let i = 0; i < 5; i++) {
    const c = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    try { await ParentCode.create({ code_hash: sha(c), student: studentId, created_by: byId, expires_at: new Date(Date.now() + 7 * 864e5) }); return c; } catch (e) { if (e.code !== 11000) throw e; }
  }
  return null;
}

async function createStudentAccount({ full_name, group, level, by }) {
  const { trialFields } = require('../controllers/authController');
  await require('./platform').needSeat(1); // markazning to'langan joyi tugagan bo'lsa 409
  const lv = LEVELS.includes(level) ? level : LEVELS[0];
  const password = genPassword();
  const s = await User.create({
    full_name: String(full_name).trim().replace(/\s+/g, ' ').slice(0, 80), group_name: group, level: lv, current_day: LEVEL_START[lv] || 1, placement_pending: false,
    password_hash: await bcrypt.hash(password, 10), legacy_id: crypto.randomUUID(), ...trialFields(),
  });
  const parent_code = await newParentCode(s._id, by && by._id);
  return { user: s, password, parent_code };
}

module.exports = { createStudentAccount, newParentCode, genPassword };
