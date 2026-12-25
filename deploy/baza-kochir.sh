#!/usr/bin/env bash
# Eski serverdagi bazani (masalan MongoDB Atlas) shu serverga ko'chirish. ornat.sh dan keyin, bir marta:
#   sudo bash deploy/baza-kochir.sh
# Eski bazaga tegilmaydi, faqat o'qiladi. Eski manzil ekranga chiqmaydi va hech qayerga yozilmaydi.
set -Eeuo pipefail
umask 077
UY="${HT_ILDIZ:-}/opt/husanboy" XIZMAT=husanboy
ENV="$UY/.env" KOD="$UY/ilova"
toxta() { printf '\n\033[1;31mTO'"'"'XTADI: %s\033[0m\n' "$*" >&2; exit 1; }
yoz() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
trap 'printf "\n\033[1;31mXATO: %s-qatorda to'"'"'xtadi. Eski baza butun.\033[0m\n" "$LINENO" >&2; systemctl start "$XIZMAT" 2>/dev/null || true' ERR
[ "$(id -u)" = 0 ] || toxta "sudo bilan ishlating"
[ -f "$ENV" ] || toxta "Avval ornat.sh ni ishlating"
command -v mongodump >/dev/null && command -v mongorestore >/dev/null || toxta "mongodump topilmadi (ornat.sh MongoDB bilan birga o'rnatadi)"
YANGI="$(sed -n 's/^MONGO_URI=//p' "$ENV" | tail -1 | tr -d "\"'\r")"
nomi() { local x="${1#*://}"; case "$x" in */*) x="${x#*/}"; x="${x%%\?*}" ;; *) x="" ;; esac; echo "${x:-test}"; } # manzildagi baza nomi
# mongorestore manzilida baza nomi bo'lsa, nusxadagi boshqa nomli bazani jimgina tashlab ketadi: shuning uchun nomsiz manzil beriladi
nomsiz() { local q="" x="${1%%\?*}" h; case "$1" in *\?*) q="?${1#*\?}" ;; esac; h="${x#*://}"; echo "${x%%://*}://${h%%/*}/$q"; }
[[ "$YANGI" =~ ^mongodb://(127\.0\.0\.1|localhost)[:/] ]] || toxta ".env dagi MONGO_URI shu serverdagi baza emas"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT

ESKI="${ESKI_MONGO_URI:-}"
if [ -z "$ESKI" ]; then echo "Eski bazaning MONGO_URI sini joylang (yozganingiz ko'rinmaydi) va Enter bosing:"; read -rs ESKI; fi
[[ "$ESKI" =~ ^mongodb(\+srv)?:// ]] || toxta "Bu MONGO_URI emas (mongodb:// yoki mongodb+srv:// bilan boshlanadi)"
[ "$ESKI" != "$YANGI" ] || toxta "Eski va yangi manzil bir xil"
printf 'uri: "%s"\n' "$ESKI" > "$T/eski"; printf 'uri: "%s"\n' "$(nomsiz "$YANGI")" > "$T/yangi"
SANA="$KOD/deploy/baza-sana.js"

yoz "1/4 Tekshiruv"
NECHTA="$(cd "$KOD" && BAZA_A="$YANGI" node "$SANA" users)"
if [ "$NECHTA" -gt 0 ] && [ "${1:-}" != "--ustidan" ]; then toxta "Yangi bazada $NECHTA ta hisob bor. Ular o'chib, eskisi yozilsinmi? Shunda: sudo bash deploy/baza-kochir.sh --ustidan"; fi
if [ "$NECHTA" -gt 0 ]; then echo "Yangi bazadan avval nusxa: $(bash "$UY/zaxira.sh")"; fi
echo "Eski serverni shu payt to'xtatib turing: ko'chirish paytida yozilgan natija tushib qolishi mumkin."

yoz "2/4 Eski bazadan o'qish"
mongodump --quiet --config "$T/eski" --db "$(nomi "$ESKI")" --gzip --archive="$T/baza.gz"
echo "Olindi: $(du -h "$T/baza.gz" | cut -f1)"

yoz "3/4 Yangi bazaga yozish"
systemctl stop "$XIZMAT"
(cd "$KOD" && BAZA_A="$YANGI" node "$SANA" --tozala)
mongorestore --quiet --config "$T/yangi" --gzip --archive="$T/baza.gz" --drop --nsFrom "$(nomi "$ESKI").*" --nsTo "$(nomi "$YANGI").*"
(cd "$KOD" && BAZA_A="$ESKI" BAZA_B="$YANGI" node "$SANA") || { systemctl start "$XIZMAT"; toxta "Sonlar mos kelmadi (yuqorida). Eski server ishlab turgan bo'lsa to'xtatib, qayta ishlating: sudo bash deploy/baza-kochir.sh --ustidan"; }

yoz "4/4 Kirish kaliti"
if [ -t 0 ] && [ -z "${ESKI_MONGO_URI:-}" ]; then
  echo "Eski serverdagi JWT_SECRET ni joylang (ko'rinmaydi). Oldin kiritgan bo'lsangiz, shunchaki Enter. Umuman kiritilmasa, hamma ilovaga qaytadan parol bilan kiradi:"
  read -rs J; if [ -n "$J" ]; then sed -i '/^JWT_SECRET=/d' "$ENV"; printf 'JWT_SECRET=%s\n' "$J" >> "$ENV"; echo "Yozildi"; fi
fi
systemctl start "$XIZMAT"
for _ in $(seq 1 45); do curl -fsS -m 3 "http://127.0.0.1:$(sed -n 's/^PORT=//p' "$ENV" | tail -1)/api/auth/setup-status" >/dev/null 2>&1 && { yoz "Tayyor: baza ko'chdi, server ishlayapti"; exit 0; }; sleep 1; done
toxta "Server ishga tushmadi: sudo journalctl -u $XIZMAT -n 50"
