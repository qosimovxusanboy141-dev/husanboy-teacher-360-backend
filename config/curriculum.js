/**
 * Kurs sozlamalari (360 kunlik tizim). Kun jadvali: config/course360.json (lib/course450.js).
 * LEVELS — foydalanuvchi `level` maydoni qiymatlari (eski yozuvlar buzilmasligi uchun 5 tasi qoldirilgan;
 * yangi tizim faqat dastlabki 4 tasini beradi: A1 beginner, A2 elementary, B1 pre-intermediate, B2 intermediate).
 */
const { TOTAL_DAYS } = require('../lib/course450');

const LEVELS = ['beginner', 'elementary', 'pre-intermediate', 'intermediate', 'upper-intermediate'];
const PASS_THRESHOLD_PERCENT = 80;
const SUBSCRIPTION_DAYS = 30;

module.exports = { LEVELS, TOTAL_DAYS, PASS_THRESHOLD_PERCENT, SUBSCRIPTION_DAYS };
