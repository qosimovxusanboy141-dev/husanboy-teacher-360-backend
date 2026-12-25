/**
 * Mustaqil o'quvchilar bir-birini tanimaydi (markaz ham, guruh ham yo'q). Shuning uchun boshqalarga ism qisqartirib
 * ko'rsatiladi ("Husanboy Q.") va rasmi berilmaydi. Markaz ichida hamma avvalgidek to'liq ko'rinadi.
 */
const O = require('./org');
const SOLO = 'solo', FAM = /(ov|ev|ova|eva|yev|yeva|zoda|xon?ov|skiy|skaya)$/i;
const isSolo = () => O.one() === SOLO;
function shortName(full) {
  const w = String(full || '').trim().split(/\s+/).filter(Boolean); if (w.length < 2) return w[0] || '';
  const [name, fam] = FAM.test(w[0]) && !FAM.test(w[1]) ? [w[1], w[0]] : [w[0], w[1]]; // "Qosimov Husanboy" ham, "Husanboy Qosimov" ham
  return `${name} ${fam[0].toUpperCase()}.`;
}
const publicName = (full, mine = false) => (!mine && isSolo() ? shortName(full) : full);
const publicPhoto = (a, mine = false) => (!mine && isSolo() ? null : a);
module.exports = { isSolo, shortName, publicName, publicPhoto };
