#!/usr/bin/env bash
# Husanboy Teacher: serverga o'rnatish va yangilash (Ubuntu 22.04 yoki 24.04, root huquqi)
#
#   Birinchi marta:   sudo bash deploy/ornat.sh domen.uz pochta@manzil.uz
#   Yangilash:        sudo bash deploy/ornat.sh            (domen va pochta eslab qolingan)
#
# Nima qiladi: Node.js, MongoDB, nginx va HTTPS ni o'rnatadi, ilovani xizmat qilib yoqadi, har kecha bazadan nusxa oladi.
# Takror ishlatish xavfsiz: baza, .env va rasmlar o'chmaydi. Yangi kod ishga tushmasa, oldingisi o'zi qaytadi.
# Pochta faqat HTTPS sertifikati (Let's Encrypt) uchun. Uni yozish — Let's Encrypt shartlariga rozilik demakdir.
set -Eeuo pipefail
umask 022

ILDIZ="${HT_ILDIZ:-}"                 # faqat sinov uchun: boshqa papkaga o'rnatish
UY="$ILDIZ/opt/husanboy"              # hamma narsa shu yerda
KOD="$UY/ilova" YANGI="$UY/ilova.yangi" OLD="$UY/ilova.oldin" ENV="$UY/.env" WEB="$UY/web" RASM="$UY/uploads" ZAX="$UY/zaxira"
ODAM=husanboy XIZMAT=husanboy PORT=5000 NODE_V=24
MANBA="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

yoz() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
diqqat() { printf '\033[1;33mDIQQAT: %s\033[0m\n' "$*"; }
toxta() { printf '\n\033[1;31mTO'"'"'XTADI: %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\n\033[1;31mXATO: %s-qatorda to'"'"'xtadi. Yuqoridagi yozuvni Antigravity yoki Claude ga ko'"'"'rsating.\033[0m\n" "$LINENO" >&2' ERR

# ---------- tekshiruv ----------
[ "$(id -u)" = 0 ] || toxta "sudo bilan ishlating: sudo bash deploy/ornat.sh domen.uz pochta@manzil.uz"
[ -f "$MANBA/server.js" ] && [ -f "$MANBA/package-lock.json" ] || toxta "server.js topilmadi. Skript enzo-app/deploy ichida turishi kerak."
# shellcheck source=/dev/null
. /etc/os-release
case "${VERSION_ID:-}" in 22.04) NOM=jammy ;; 24.04) NOM=noble ;; *) toxta "Ubuntu 22.04 yoki 24.04 kerak (sizda: ${PRETTY_NAME:-nomalum})." ;; esac
[ "$MANBA" != "$KOD" ] || toxta "Yangi kodni boshqa papkaga (masalan /root/enzo-app) yuklab, skriptni o'sha yerdan ishlating."
mkdir -p "$UY"
DOMEN="${1:-$(cat "$UY/domen" 2>/dev/null || true)}"; DOMEN="${DOMEN#http://}"; DOMEN="${DOMEN#https://}"; DOMEN="${DOMEN%%/*}"; DOMEN="${DOMEN#www.}"; DOMEN="${DOMEN,,}"
POCHTA="${2:-$(cat "$UY/pochta" 2>/dev/null || true)}"
[[ "$DOMEN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || toxta "Domenni yozing: sudo bash deploy/ornat.sh domen.uz pochta@manzil.uz"
echo "$DOMEN" > "$UY/domen"
[ -z "$POCHTA" ] || echo "$POCHTA" > "$UY/pochta"
env_ol() { [ -f "$ENV" ] || return 0; sed -n "s/^$1=//p" "$ENV" | tail -1 | tr -d "\"'\r"; }
BAZA="$(env_ol MONGO_URI)"; BAZA="${BAZA:-mongodb://127.0.0.1:27017/husanboy_teacher}"
ICHKI=0; [[ "$BAZA" =~ ^mongodb://(127\.0\.0\.1|localhost)[:/] ]] && ICHKI=1

# ---------- dasturlar ----------
yoz "1/7 Kerakli dasturlar"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx certbot curl ca-certificates gnupg rsync openssl >/dev/null
NODE=""
node_top() { # /root yoki /home ichidagi (nvm) Node xizmatga yaramaydi: xizmat alohida foydalanuvchi nomidan ishlaydi
  local n; for n in /usr/bin/node "$(command -v node || true)"; do
    if [ -x "$n" ] && [[ "$n" != /root/* && "$n" != /home/* ]] && [ "$("$n" -p 'process.versions.node.split(".")[0]')" -ge 22 ]; then NODE="$n"; return 0; fi
  done; return 1
}
if ! node_top; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
  echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_V.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq; apt-get install -y -qq nodejs >/dev/null
  node_top || toxta "Node.js $NODE_V o'rnatilmadi"
fi
echo "Node.js $("$NODE" -v)"
if [ "$ICHKI" = 1 ] && ! command -v mongod >/dev/null; then
  [ "$(uname -m)" != x86_64 ] || grep -qw avx /proc/cpuinfo || toxta "Server protsessorida AVX yo'q, MongoDB ishlamaydi. Hosting yordamiga yozing: «VPS ga CPU host-passthrough (AVX) yoqib bering»."
  curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc | gpg --dearmor --yes -o /usr/share/keyrings/mongodb-server-8.0.gpg
  echo "deb [arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg] https://repo.mongodb.org/apt/ubuntu $NOM/mongodb-org/8.0 multiverse" > /etc/apt/sources.list.d/mongodb-org-8.0.list
  apt-get update -qq; apt-get install -y -qq mongodb-org >/dev/null
fi
if [ "$ICHKI" = 1 ]; then systemctl enable --now mongod >/dev/null 2>&1; echo "MongoDB shu serverda (tashqaridan ochilmaydi)"; else echo "Baza boshqa serverda (.env dagi MONGO_URI)"; fi

# ---------- papkalar va sozlama ----------
yoz "2/7 Sozlamalar"
id "$ODAM" >/dev/null 2>&1 || useradd --system --home-dir "$UY" --shell /usr/sbin/nologin "$ODAM"
mkdir -p "$WEB" "$RASM" "$ZAX" "$UY/.npm"; chmod 700 "$ZAX"; chown -R "$ODAM:$ODAM" "$UY/.npm"
if [ ! -f "$ENV" ]; then
  cat > "$ENV" <<ENVF
# Husanboy Teacher server sozlamalari. BU FAYLNI HECH KIMGA YUBORMANG.
# O'zgartirgach: sudo systemctl restart $XIZMAT
PORT=$PORT
BIND_HOST=127.0.0.1
PUBLIC_URL=https://$DOMEN
ALLOWED_ORIGINS=https://$DOMEN,https://www.$DOMEN
MONGO_URI=$BAZA
JWT_SECRET=$(openssl rand -hex 32)
SETUP_CODE=$(openssl rand -hex 6)
CRON_SECRET=$(openssl rand -hex 16)
WEB_DIR=$WEB
UPLOAD_DIR=$RASM

# To'lov (kalitlar Payme va Click kabinetidan)
PAYME_MERCHANT_ID=
PAYME_KEY=
PAYME_TEST=1
CLICK_SERVICE_ID=
CLICK_MERCHANT_ID=
CLICK_SECRET_KEY=

# Onlayn dars (Cloudflare Realtime SFU)
CF_REALTIME_APP_ID=
CF_REALTIME_APP_SECRET=

# Telegram bot, push xabar, AI
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=$(openssl rand -hex 24)
TELEGRAM_TEACHER_IDS=
BACKUP_CHAT_ID=
FIREBASE_SERVICE_ACCOUNT=
GEMINI_API_KEY=

# CRM: manzil yozilsa, saytdagi har bir ariza shu yerga ham JSON bo'lib boradi
CRM_URL=
CRM_TOKEN=
ENVF
  echo ".env yaratildi: $ENV"
else echo ".env bor: kalitlaringiz tegilmadi"; fi
bolsin() { grep -q "^$1=." "$ENV" || { sed -i "/^$1=\$/d" "$ENV"; echo "$1=$2" >> "$ENV"; }; } # yetishmayotganini qo'shadi, borini o'zgartirmaydi
bolsin PORT "$PORT"; bolsin BIND_HOST 127.0.0.1; bolsin MONGO_URI "$BAZA"; bolsin JWT_SECRET "$(openssl rand -hex 32)"; bolsin PUBLIC_URL "https://$DOMEN"; bolsin WEB_DIR "$WEB"; bolsin UPLOAD_DIR "$RASM"; bolsin CRON_SECRET "$(openssl rand -hex 16)"; bolsin TELEGRAM_WEBHOOK_SECRET "$(openssl rand -hex 24)"
if [ "$(env_ol PUBLIC_URL)" != "https://$DOMEN" ]; then # domen o'zgargan bo'lsa: QR va to'lov havolalari ham yangi manzilga o'tadi
  sed -i "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$DOMEN|" "$ENV"; echo "Sayt manzili yangilandi: https://$DOMEN"
fi
M="$(env_ol ALLOWED_ORIGINS)"; if [ -n "$M" ] && [[ ",$M," != *",https://$DOMEN,"* ]]; then sed -i "s|^ALLOWED_ORIGINS=.*|ALLOWED_ORIGINS=$M,https://$DOMEN,https://www.$DOMEN|" "$ENV"; fi
chown "$ODAM:$ODAM" "$ENV"; chmod 600 "$ENV"

# ---------- bazadan nusxa ----------
yoz "3/7 Bazadan nusxa"
cat > "$UY/zaxira.sh" <<ZXF
#!/usr/bin/env bash
# Har kecha bazadan nusxa (oxirgi 14 kun saqlanadi). Qo'lda: sudo bash $UY/zaxira.sh
set -euo pipefail; umask 077
U="\$(sed -n 's/^MONGO_URI=//p' "$ENV" | tail -1 | tr -d "\"'\r")"; C="\$(mktemp)"; trap 'rm -f "\$C"' EXIT
printf 'uri: "%s"\n' "\$U" > "\$C"
F="$ZAX/baza_\$(date +%F_%H%M).gz"
mongodump --quiet --config "\$C" --gzip --archive="\$F.tmp" && mv "\$F.tmp" "\$F"
ls -1t "$ZAX"/baza_*.gz | tail -n +15 | xargs -r rm -f
echo "\$F"
ZXF
chmod 700 "$UY/zaxira.sh"
if command -v mongodump >/dev/null; then
  mkdir -p "$ILDIZ/etc/cron.d"; echo "30 3 * * * root bash $UY/zaxira.sh >/dev/null 2>>/var/log/husanboy-zaxira.log" > "$ILDIZ/etc/cron.d/husanboy-zaxira"
  if [ -f "$KOD/server.js" ] && [ "$ICHKI" = 1 ]; then bash "$UY/zaxira.sh"; elif [ -f "$KOD/server.js" ]; then bash "$UY/zaxira.sh" || diqqat "tashqi bazadan nusxa olinmadi, davom etilmoqda"; else echo "Birinchi o'rnatish: nusxa oladigan narsa hali yo'q"; fi
else diqqat "mongodump yo'q (baza boshqa serverda): nusxani o'sha baza xizmatidan oling."; fi

# ---------- kod ----------
yoz "4/7 Ilova kodi"
# Yangi kod alohida papkada tayyorlanadi: shu paytda ishlab turgan ilovaga tegilmaydi, internet uzilsa ham hech narsa buzilmaydi
OLDIN=0; [ ! -f "$KOD/server.js" ] || OLDIN=1
rm -rf "$YANGI"; mkdir -p "$YANGI"
rsync -a --chmod=D755,F644 --exclude node_modules --exclude .env --exclude .git --exclude uploads --exclude zaxira --exclude tests --exclude 'public/app' "$MANBA/" "$YANGI/"
ln -sfn "$ENV" "$YANGI/.env"; chown -R "$ODAM:$ODAM" "$YANGI" "$RASM"
(cd "$YANGI" && runuser -u "$ODAM" -- env HOME="$UY" npm_config_cache="$UY/.npm" PATH="$(dirname "$NODE"):$PATH" npm ci --omit=dev --no-audit --no-fund --loglevel=error >/dev/null)
echo "Kod tayyor"
# Saytdagi ilova: web/ papkasi (enzo-app yonida) yoki enzo-app/public/app
for W in "$MANBA/../web" "$MANBA/public/app"; do
  if [ -f "$W/index.html" ] && [ -d "$W/kurs" ]; then rsync -a --chmod=D755,F644 --delete "$W/" "$WEB/"; echo "Saytdagi ilova joylandi: $(du -sh "$WEB" | cut -f1)"; break; fi
done
[ -f "$WEB/index.html" ] || diqqat "saytdagi ilova (web papkasi) hali yo'q: kompyuter va iPhone uchun kerak. Kelgach skriptni qayta ishlating."

# ---------- xizmat ----------
yoz "5/7 Xizmat"
mkdir -p "$ILDIZ/etc/systemd/system"
cat > "$ILDIZ/etc/systemd/system/$XIZMAT.service" <<UNIT
[Unit]
Description=Husanboy Teacher serveri
After=network-online.target mongod.service
Wants=network-online.target

[Service]
User=$ODAM
WorkingDirectory=$KOD
Environment=NODE_ENV=production
ExecStart=$NODE server.js
Restart=always
RestartSec=3
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload; systemctl enable "$XIZMAT" >/dev/null 2>&1
sogmi() { for _ in $(seq 1 "${HT_KUT:-45}"); do curl -fsS -m 3 "http://127.0.0.1:$(env_ol PORT)/api/auth/setup-status" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
if [ "$OLDIN" = 1 ]; then rm -rf "$OLD"; mv "$KOD" "$OLD"; else rm -rf "$KOD"; fi
mv "$YANGI" "$KOD"; systemctl restart "$XIZMAT"
if ! sogmi; then
  journalctl -u "$XIZMAT" -n 25 --no-pager 2>/dev/null || true
  if [ "$OLDIN" = 1 ]; then
    diqqat "yangi kod ishga tushmadi, oldingisi qaytarilmoqda"
    rm -rf "$UY/ilova.xato"; mv "$KOD" "$UY/ilova.xato"; mv "$OLD" "$KOD"; systemctl restart "$XIZMAT"
    if sogmi; then toxta "Yangilanish bekor qilindi, sayt va ilova oldingi holatda ishlayapti. Sababi yuqorida."; fi
  fi
  toxta "Server ishga tushmadi. Sababi yuqorida (ko'pincha .env dagi MONGO_URI)."
fi
echo "Server ishlayapti"

# ---------- nginx va HTTPS ----------
yoz "6/7 Sayt manzili va HTTPS"
NGX="$ILDIZ/etc/nginx"; mkdir -p "$NGX/sites-available" "$NGX/sites-enabled" "$ILDIZ/var/www/html"
SERT="$ILDIZ/etc/letsencrypt/live/$DOMEN"
proksi() { cat <<PRX
    client_max_body_size 40m;
    location / {
        proxy_pass http://127.0.0.1:$(env_ol PORT);
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
PRX
}
NOMLAR="$DOMEN"; getent ahosts "www.$DOMEN" >/dev/null 2>&1 && NOMLAR="$DOMEN www.$DOMEN"
T80="listen 80;"; T443="listen 443 ssl http2;"
if [ -f /proc/net/if_inet6 ]; then T80="$T80 listen [::]:80;"; T443="$T443 listen [::]:443 ssl http2;"; fi # ba'zi VPS'larda IPv6 o'chirilgan
nginx_yoz() {
  { echo "# ornat.sh yozadi: qo'lda o'zgartirsangiz, keyingi yangilashda qayta yoziladi"
    if [ -f "$SERT/fullchain.pem" ]; then
      echo "server {"; echo "    $T80"; echo "    server_name $DOMEN www.$DOMEN;"
      echo "    location /.well-known/acme-challenge/ { root $ILDIZ/var/www/html; }"; echo "    location / { return 301 https://$DOMEN\$request_uri; }"; echo "}"
      echo "server {"; echo "    $T443"; echo "    server_name $DOMEN www.$DOMEN;"
      echo "    ssl_certificate $SERT/fullchain.pem;"; echo "    ssl_certificate_key $SERT/privkey.pem;"
      echo "    ssl_protocols TLSv1.2 TLSv1.3;"; echo "    ssl_session_cache shared:HT:10m;"; echo "    ssl_session_timeout 1d;"
      echo "    add_header Strict-Transport-Security \"max-age=15552000\" always;"; proksi; echo "}"
    else
      echo "server {"; echo "    $T80"; echo "    server_name $DOMEN www.$DOMEN;"
      echo "    location /.well-known/acme-challenge/ { root $ILDIZ/var/www/html; }"; proksi; echo "}"
    fi; } > "$NGX/sites-available/husanboy"
  ln -sfn "$NGX/sites-available/husanboy" "$NGX/sites-enabled/husanboy"
  nginx -t -q 2>/dev/null || nginx -t || toxta "nginx sozlamasi xato"
  systemctl reload nginx || systemctl restart nginx
}
if [ -e "$NGX/sites-enabled/default" ]; then rm -f "$NGX/sites-enabled/default"; fi
nginx_yoz
if [ ! -f "$SERT/fullchain.pem" ]; then
  BU="$(curl -4fsS -m 8 https://api.ipify.org 2>/dev/null || true)"; U="$(getent ahostsv4 "$DOMEN" 2>/dev/null | awk 'NR==1{print $1}' || true)"
  if [ -z "$POCHTA" ]; then diqqat "HTTPS uchun pochta kerak: sudo bash deploy/ornat.sh $DOMEN pochta@manzil.uz"
  elif [ -z "$U" ] || { [ -n "$BU" ] && [ "$U" != "$BU" ]; }; then diqqat "$DOMEN hali shu serverga ulanmagan (domen: ${U:-topilmadi}, server: ${BU:-nomalum}). Domen kabinetida A yozuvini ${BU:-server IP} ga to'g'rilang, 10-60 daqiqadan keyin skriptni qayta ishlating."
  else
    read -r -a N <<< "$NOMLAR"; D=(); for x in "${N[@]}"; do D+=(-d "$x"); done
    if certbot certonly --webroot -w "$ILDIZ/var/www/html" "${D[@]}" --cert-name "$DOMEN" --non-interactive --agree-tos -m "$POCHTA" --deploy-hook "systemctl reload nginx"; then nginx_yoz; echo "HTTPS yoqildi (o'zi yangilanib turadi)"; else diqqat "HTTPS olinmadi. Sababi yuqorida; domen to'g'ri ulangach qayta ishlating."; fi
  fi
else echo "HTTPS bor"; fi
UFW="$(ufw status 2>/dev/null || true)"
if [[ "$UFW" == *"Status: active"* ]]; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; echo "Himoya devorida 80 va 443 ochildi"; fi

# ---------- yakun ----------
yoz "7/7 Tayyor"
S=http; [ -f "$SERT/fullchain.pem" ] && S=https
echo "Sayt:            $S://$DOMEN"
echo "Saytdagi ilova:  $S://$DOMEN/app/"
echo "Payme manzili:   https://$DOMEN/api/pay/payme"
echo "Click manzili:   https://$DOMEN/api/pay/click/prepare  va  https://$DOMEN/api/pay/click/complete"
echo "Kalitlar:        sudo nano $ENV   keyin   sudo systemctl restart $XIZMAT"
echo "Yozuvlar (log):  sudo journalctl -u $XIZMAT -n 50"
HOLAT="$(curl -fsS -m 5 "http://127.0.0.1:$(env_ol PORT)/api/auth/setup-status" || true)"
if [ "$S" = https ] && [ -n "$(env_ol TELEGRAM_BOT_TOKEN)" ]; then # bot yangi manzildan javob beradi
  TELEGRAM_BOT_TOKEN="$(env_ol TELEGRAM_BOT_TOKEN)" TELEGRAM_WEBHOOK_SECRET="$(env_ol TELEGRAM_WEBHOOK_SECRET)" "$NODE" "$KOD/scripts/telegramSetup.js" "https://$DOMEN" || true
fi
if [[ "$HOLAT" == *'"needed":true'* ]]; then
  echo; echo "Baza bo'sh. Eski ma'lumot bo'lsa:   sudo bash deploy/baza-kochir.sh"
  echo "Yangidan boshlansa, rahbar hisobi kodi: $(env_ol SETUP_CODE)   (ilovada logotip 5 marta bosiladi)"
fi
