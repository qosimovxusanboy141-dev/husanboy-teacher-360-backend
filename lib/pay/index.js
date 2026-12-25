/**
 * Onlayn to'lov: qaysi tizimlar ulangan (kaliti server sozlamasida bor).
 * Yangi tizim qo'shish: lib/pay/<nomi>.js yoziladi ({ id, name, ready, missing, link, webhook }) va shu ro'yxatga qo'shiladi, routes/payRoutes.js ga manzili.
 */
const PROVIDERS = { payme: require('./payme'), click: require('./click') };
const list = () => Object.values(PROVIDERS);
const enabled = () => list().filter((p) => p.ready()).map((p) => ({ id: p.id, name: p.name }));
const status = () => list().map((p) => ({ id: p.id, name: p.name, ready: p.ready(), missing: p.missing() }));
module.exports = { PROVIDERS, enabled, status };
