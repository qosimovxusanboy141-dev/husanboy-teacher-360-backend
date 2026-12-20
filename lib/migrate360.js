/**
 * Eski 450 kunlik kurs (A1 90, A2 84, B1 90, B2 108, C1 78 kun) -> yangi 360 kunlik kurs (har daraja 90 kun).
 * O'quvchi o'z darajasi ichidagi shu nisbiy joyga o'tadi. C1 dagilar B2 ning oxirgi kuniga qo'yiladi.
 * Sof funksiyalar — bazasiz sinaladi.
 */
const CV = 360;
const OLD = [['A1', 1, 90], ['A2', 91, 174], ['B1', 175, 264], ['B2', 265, 372], ['C1', 373, 450]];
const NEW_START = { A1: 1, A2: 91, B1: 181, B2: 271 };

/** eski kun (1..450, 451 = tugagan) -> yangi kun (1..360) */
function mapOldDay(oldDay) {
  const d = Math.max(1, Math.floor(Number(oldDay)) || 1);
  if (d > 372) return 360;
  const [lv, from, to] = OLD.find(([, , t]) => d <= t);
  const pos = (d - from) / (to - from); // 0..1
  return NEW_START[lv] + Math.round(pos * 89);
}

/** eski 646 kunlik tizimdagi daraja id'si -> yangi kursdagi daraja boshi */
const LEVEL_START = { beginner: 1, elementary: 91, 'pre-intermediate': 181, intermediate: 271, 'upper-intermediate': 271 };

/**
 * Eski holatdan yangi holat: kun belgilari yangi kunga qadar "o'tilgan", ballar saqlanadi (kalit oldiga 'old_'),
 * ism, guruh ligasi va sertifikatlar saqlanadi. Eski xatolar banki va bosqich holatlari tashlanadi.
 */
function convertState(old, newDay) {
  const s = old && typeof old === 'object' ? old : {};
  const u = Math.max(0, Math.min(359, newDay - 1));
  const d = {};
  for (let i = 0; i < u; i++) d[i] = { s: {}, t: null, c: 1, at: '' };
  const pts = {};
  for (const [k, v] of Object.entries(s.pts && typeof s.pts === 'object' ? s.pts : {})) pts['old_' + k] = v;
  const keep = {};
  for (const k of ['name', 'me', 'cert', 'lg', 'gm', 'grp']) if (s[k] !== undefined) keep[k] = s[k];
  return { ...keep, cv: CV, u, d, ls: {}, pts, migrated_from: 450 };
}

module.exports = { CV, mapOldDay, convertState, LEVEL_START };
