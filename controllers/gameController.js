const User = require('../models/User');
const G = require('../config/gamification');
const game = require('../services/gameService');
const WORDS = require('../config/words360.json'); // WORDS[kun-1] = [[en, uz], ...] — ilovadagi kurs lug'ati
const { TOTAL_DAYS } = require('../lib/course450');

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { console.error('gameController xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

const getProfile = wrap(async (req, res) => res.status(200).json(await game.profile(req.user._id)));

const getBoard = wrap(async (req, res) => res.status(200).json(await game.weeklyBoard(req.user._id)));

const listGames = wrap(async (req, res) => res.status(200).json({ games: G.GAMES }));

/** O'yin so'zlari: bugungi kurs kuni so'zlari + oxirgi 14 kundagi so'zlar (takrorlash). */
const getGameWords = wrap(async (req, res) => {
  const day = Math.min(Math.max(1, req.user.course_day || req.user.current_day || 1), TOTAL_DAYS);
  const seen = new Set();
  const pick = (d) => (WORDS[d - 1] || []).filter(([w]) => !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase())).map(([word, translation_uz]) => ({ word, translation_uz }));
  const today = pick(day);
  const earlier = [];
  for (let d = day - 1; d >= Math.max(1, day - 14); d--) earlier.push(...pick(d));
  res.status(200).json({ day, today, earlier, words: [...today, ...earlier].slice(0, 80) });
});

const postResult = wrap(async (req, res) => {
  const r = await game.onGameResult(req.user._id, req.body || {});
  if (r.error) return res.status(400).json({ message: r.error });
  res.status(200).json(r);
});

const getShop = wrap(async (req, res) => {
  const u = await User.findById(req.user._id).select('coins owned_items equipped streak_freezes').lean();
  res.status(200).json({ coins: u.coins || 0, streak_freezes: u.streak_freezes || 0, items: game.shop(u) });
});

const postBuy = wrap(async (req, res) => {
  const r = await game.buy(req.user._id, String(req.body?.item_id || ''));
  if (r.status !== 200) return res.status(r.status).json({ message: r.message });
  res.status(200).json({ ok: true, profile: await game.profile(req.user._id) });
});

const postEquip = wrap(async (req, res) => {
  const r = await game.equip(req.user._id, String(req.body?.item_id || ''));
  if (r.status !== 200) return res.status(r.status).json({ message: r.message });
  res.status(200).json({ ok: true });
});

module.exports = { getProfile, getBoard, listGames, getGameWords, postResult, getShop, postBuy, postEquip };
