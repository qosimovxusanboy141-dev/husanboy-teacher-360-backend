/**
 * Markaz rahbari o'z obunasini ko'radi (ota-ona, ustoz va o'quvchiga faqat markaz nomi beriladi).
 *  GET  /api/org           holat, joylar, narx, to'lovlar tarixi
 *  POST /api/org/seats     { seats } — qo'shimcha joy so'rash: egasiga xabar boradi
 *  POST /api/org/profile   { phone, city } — aloqa raqami ("Darslar yopiq" ekrani va chekda chiqadi)
 */
const User = require('../models/User');
const Org = require('../models/Org');
const OrgPay = require('../models/OrgPay');
const O = require('../lib/org');
const P = require('../lib/platform');
const B = require('../lib/orgBilling');
const { emit } = require('../lib/events');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message, ...(e.extra || {}) }); console.error('markaz xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };

async function view(req) {
  const org = await P.orgView(req.user); if (!org || !org.sub) return { org };
  const pays = await OrgPay.find({ org: org.id, cancelled: false }).sort({ createdAt: -1 }).limit(24).lean();
  const next = P.amountFor(await P.getOrg(org.id), Math.max(org.sub.seats, org.sub.used), 30);
  return { org: { ...org, sub: { ...org.sub, next_amount: next } }, pays: pays.map((p) => ({ id: p._id, at: P.local(p.createdAt), seats: p.seats, days: p.days, amount: p.amount, method: p.method, until: P.local(p.until), note: p.note })), tiers: org.kind === 'teacher' ? null : P.platform().tiers, online: require('../lib/pay').enabled() };
}
const me = wrap(async (req, res) => res.status(200).json(await view(req)));

const seats = wrap(async (req, res) => {
  const org = await P.getOrg(O.one()); if (P.free(org)) throw P.bad(400, "Joy chegarasi yo'q");
  const n = Math.round(Number((req.body || {}).seats)); if (!(n >= 1 && n <= 5000)) throw P.bad(400, 'Nechta joy kerakligini yozing');
  await Org.updateOne({ _id: org._id }, { $set: { want_seats: n, want_at: new Date() } }); P.forget(org._id);
  await O.run(O.MAIN, async () => {
    const owners = await User.find({ role: 'admin', owner: true }).select('_id').lean();
    await emit({ type: 'org_seats', key: `o:seats:${org._id}:${n}:${B.today()}`, severity: 'warn', to: owners.map((o) => o._id), title: `${org.name}: yana ${n} ta joy so'radi`, body: `Hozir ${org.seats} ta joy. Rahbar: ${org.head_name || ''}` });
  });
  res.status(200).json({ ...(await view(req)), message: "So'rov yuborildi. To'lov kelishilgach joy ochiladi." });
});

const profile = wrap(async (req, res) => {
  const b = req.body || {}, set = {};
  if (b.phone !== undefined) { set.phone = b.phone ? User.normPhone(b.phone) : null; if (b.phone && !set.phone) throw P.bad(400, "Telefon raqam noto'g'ri"); }
  if (b.city !== undefined) set.city = String(b.city || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  await Org.updateOne({ _id: O.one() }, { $set: set }, { upsert: false }); P.forget(O.one());
  res.status(200).json({ ...(await view(req)), message: 'Saqlandi' });
});
module.exports = { me, seats, profile };
