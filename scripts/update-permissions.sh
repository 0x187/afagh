#!/usr/bin/env bash
# هم‌ترازسازی کاتالوگ مجوزها و نگاشت پیش‌فرض نقش‌ها (Go-only).
# فقط جدول‌های permissions/role_permissions را لمس می‌کند؛ روی production بی‌خطر است.
#   bash scripts/update-permissions.sh [--reset-defaults]
set -Eeuo pipefail
cd "$(dirname "$0")/.."
docker compose run --rm --no-deps migrator seed-permissions "$@"
