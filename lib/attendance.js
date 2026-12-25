/**
 * Davomat hisobi — BITTA qoida, hamma joyda shu ishlatiladi:
 *   Keldi va Kechikdi — kelgan; Kelmadi — foizni tushiradi; Sababli — hisobga olinmaydi.
 *   Hisobga kiradigan dars bo'lmasa foiz yo'q (null) — 0% yoki 100% deb ko'rsatilmaydi.
 */
const STATUSES = ['present', 'late', 'absent', 'excused'];

function countMarks(list) {
  const c = { present: 0, late: 0, absent: 0, excused: 0 };
  for (const a of list) if (c[a.status] !== undefined) c[a.status]++;
  return c;
}
const attCame = (c) => (c.present || 0) + (c.late || 0);
const attBase = (c) => attCame(c) + (c.absent || 0);
const attPct = (c) => (attBase(c) ? Math.round((attCame(c) / attBase(c)) * 100) : null);

module.exports = { STATUSES, countMarks, attCame, attBase, attPct };
