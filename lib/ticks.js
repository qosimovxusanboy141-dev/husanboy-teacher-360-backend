/** Fon ishlari: har biri hamma ochiq markaz uchun navbat bilan bajariladi (server taymeri va tashqi cron shu yerdan chaqiradi). */
const O = require('./org');
const JOBS = {
  rules: { min: 15, name: 'qoidalar', fn: (o) => require('./eventRules').runRules(o) },
  reports: { min: 10, name: 'hisobotlar', fn: () => require('./reports').runReports() },
  shifts: { min: 5, name: 'ustoz davomati', fn: () => require('../controllers/shiftController').shiftTick() },
  live: { min: 5, name: 'onlayn', fn: () => require('../controllers/liveController').liveTick() },
  tasks: { min: 10, name: 'vazifalar', fn: () => require('../controllers/taskController').taskTick() },
  mocks: { min: 30, name: 'mock', fn: () => require('../controllers/mockController').mockTick() },
};
/** Butun tizim uchun bitta marta (markazma-markaz emas) */
const GLOBAL_JOBS = { orgs: { min: 30, name: 'markazlar obunasi', fn: () => require('./orgBilling').platformTick() } };
const busy = new Set();
/** Bitta ish hamma markazda. Oldingisi tugamagan bo'lsa ikkinchisi boshlanmaydi. Javob: { main: ..., <markaz>: ... } */
async function runJob(k, opts) {
  if (busy.has(k)) return { main: { skipped: 'ishlayapti' } };
  busy.add(k);
  try { if (GLOBAL_JOBS[k]) return { main: await GLOBAL_JOBS[k].fn() }; return await O.each(() => JOBS[k].fn(opts), JOBS[k].name); } finally { busy.delete(k); }
}
function start() {
  for (const [k, j] of Object.entries({ ...JOBS, ...GLOBAL_JOBS })) setInterval(() => runJob(k).catch((e) => console.error(`${j.name}:`, e.message)), j.min * 60 * 1000).unref();
}
module.exports = { JOBS, GLOBAL_JOBS, runJob, start };
