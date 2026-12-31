#!/usr/bin/env bash
# نصب سامانه جامع آفاق (Go-only از 2026-12-31) — همه‌چیز با Docker Compose:
# PostgreSQL + Redis + MinIO + migrator Go + backend-go + frontend-react.
# روی سرور Debian: ./deploy-debian.sh (رمزها را خودش می‌سازد)
# محلی: .env را از .env.prod.example بسازید و رمزها را عوض کنید، بعد این اسکریپت.
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "✗ docker پیدا نشد"; exit 1; }
[ -f .env ] || { cp .env.prod.example .env; chmod 600 .env; echo "✓ .env ساخته شد — رمزهای CHANGE_ME را عوض کنید و دوباره اجرا کنید"; exit 1; }
docker compose up -d --build
echo "✓ سامانه: http://127.0.0.1:${BACKEND_GO_PORT:-8090}/app/"
echo "  ساخت مدیر اولیه: make admin"
