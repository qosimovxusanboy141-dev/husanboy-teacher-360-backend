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

## Muhit o'zgaruvchilari
`MONGO_URI`, `JWT_SECRET`, `TELEGRAM_BOT_TOKEN`, `BACKUP_CHAT_ID`, `ALLOWED_ORIGINS`, `GEMINI_API_KEY`, `GROQ_API_KEY`.

## Test
`TEST_MONGO_URI=mongodb://127.0.0.1:27017 npm test`
