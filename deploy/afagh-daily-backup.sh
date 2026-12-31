#!/bin/bash
# پشتیبان‌گیری روزانهٔ پایگاه دادهٔ آفاق (فرمت custom pg_dump، همراه sha256)
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
TS="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
DEST=/var/backups/afagh-host
TMP="/tmp/afagh-${TS}.dump"
LOG=/var/log/afagh-daily-backup.log
mkdir -p "$DEST"
exec >>"$LOG" 2>&1
echo "[$(date -Is)] start daily backup"

# dump داخل کانتینر + کپی به میزبان + حذف فایل موقت کانتینر
docker exec afagh_pg pg_dump -U afagh -d afagh_db -Fc -f "/tmp/afagh-${TS}.dump"
docker cp "afagh_pg:/tmp/afagh-${TS}.dump" "$TMP"
docker exec afagh_pg rm -f "/tmp/afagh-${TS}.dump"

mv "$TMP" "$DEST/afagh-${TS}.dump"
(cd "$DEST" && sha256sum "afagh-${TS}.dump" > "afagh-${TS}.dump.sha256")
echo "$DEST/afagh-${TS}.dump" > "$DEST/LATEST"

# نگهداری ۷ روز اخیر
find "$DEST" -maxdepth 1 -type f -name "afagh-*.dump" -mtime +7 -delete
find "$DEST" -maxdepth 1 -type f -name "afagh-*.dump.sha256" -mtime +7 -delete

echo "[$(date -Is)] done: $DEST/afagh-${TS}.dump ($(stat -c%s "$DEST/afagh-${TS}.dump") bytes)"
