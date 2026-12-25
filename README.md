# Husanboy Teacher — backend (360 kunlik tizim)

Express + MongoDB (Mongoose), JWT. Darslar ilova ichidagi oflayn kursda (A1–B2, 4×90 = 360 kun);
server progressni saqlaydi, guruh/davomat/to'lov/uy vazifasi/xabarlar va rollarni boshqaradi.

## Tuzilma
- `config/course360.json` — 360 kun jadvali (daraja, hafta, grammatika, kitob joyi). `lib/course450.js` uni o'qiydi.
- `config/words360.json` — har kun lug'ati (`[kun-1] = [[en, uz], ...]`), o'yinlar uchun.
- `config/curriculum.js` — daraja nomlari, 80% o'tish bali, obuna muddati.
- `lib/courseMerge.js` — kurs holatini birlashtirish (hech qachon orqaga ketmaydi).
- `lib/migrate360.js`, `scripts/migrate360.js` — eski (450 kunlik) holatni 360 ga o'tkazish (zaxira bilan).
- `lib/autoBackup.js` — kunlik zaxira Telegram'ga (`BACKUP_CHAT_ID`).

## Rollar
| Rol | Nima qila oladi |
|---|---|
| student | o'z kursi, reyting, o'yinlar, talaffuz, AI suhbat, uy vazifasi, xabarlar |
| teacher | faqat `teacher_groups` dagi o'quvchilar: ro'yxat, kunni o'rnatish, ota-ona kodi |
| parent | faqat `children`: kun, bugungi ball, hafta natijasi, ilova ochiq/yopiq |
| admin (rahbar) | hammasi: o'quvchilar, to'lovlar, guruhlar, ustozlar |

## Asosiy API
| Usul | Yo'l | Kim | Izoh |
|---|---|---|---|
| POST | `/api/auth/register` `/api/auth/login` | hamma | login: `full_name` yoki `phone` + `password` |
| POST | `/api/auth/parent-register` | ota-ona | `{phone, code, password}` |
| GET/PUT | `/api/student/course` | student | kurs holati; `state.cv !== 360` bo'lsa 409 `update_required` |
| POST | `/api/student/day-score` · GET `/api/student/day-rank` | student | kun natijasi va guruhdagi o'rin |
| GET/PUT | `/api/student/day-tests` | student | kun testlari (lug'at/grammatika) |
| GET | `/api/student/me` `/progress` `/leaderboard` `/schedule` | student | |
| * | `/api/student/game/*` `/pronunciation` `/ai-chat` `/focus` `/kids` | student | qo'shimcha bo'limlar |
| * | `/api/class/*` | student/admin | davomat, uy vazifasi, xabarlar, jadval |
| * | `/api/admin/*` | admin | o'quvchilar, to'lov, guruhlar, kunni o'rnatish, bugungi panel |
| * | `/api/staff/*` | admin/teacher | ustozlar, o'quvchilar, ota-ona kodi |
| GET/POST | `/api/parent/children` `/api/parent/link` | parent | |

## Markazlar, to'lov va sayt (2-versiya)
- `lib/org.js` — markazlar orasidagi devor: har bir baza so'roviga markaz sharti o'zi qo'shiladi. Yangi model: `schema.plugin(require('../lib/org').tenant)` (unutilsa `tests/org.test.js` xato beradi).
- `lib/platform.js`, `lib/orgBilling.js`, `controllers/ownerController.js` — markaz va yakka ustozlar hisobi, narx, blok. Egasi faqat o'quvchi soni va to'lovni ko'radi.
- `lib/bookPromo.js` — kitobdagi QR (`/kitob`): chegirma telefon raqamiga yoziladi, birinchi oyga, bir marta.
- `controllers/soloController.js` — mustaqil o'quvchi: 3 kun sinov, bir martalik kod, ariza. `lib/orgRequest.js` — arizalar va CRM (`CRM_URL`).
- `lib/pay/` — Payme va Click. Payme: `/api/pay/payme`, hisob maydoni `order`. Click: `/api/pay/click/prepare`, `/api/pay/click/complete`.
- `lib/webApp.js` — saytdagi ilova `/app/` (`WEB_DIR`). Dars, audio va videolar faqat hisobiga kirgan odamga beriladi. `public/site/` — sayt.
- `controllers/qrController.js` — kompyuterga QR orqali kirish (kod saytda, skaner ilova profilida).
- `controllers/liveController.js`, `lib/cfRealtime.js` — onlayn dars (Cloudflare Realtime SFU).
- `lib/ticks.js` — taymerlar. `lib/forward.js` — ko'chgandan keyin eski server uchun ko'prik (`FORWARD_TO`).

## O'z serverimizga o'rnatish
`sudo bash deploy/ornat.sh domen.uz pochta@manzil.uz` — o'rnatish va yangilash. `sudo bash deploy/baza-kochir.sh` — eski bazani ko'chirish.

## Muhit o'zgaruvchilari
Hammasi izohi bilan `.env.example` da. Haqiqiy kalitlar faqat serverda.

## Test
`TEST_MONGO_URI=mongodb://127.0.0.1:27017 npm test`
