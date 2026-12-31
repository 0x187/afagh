#!/usr/bin/env bash
# توقف سامانه (داده حفظ می‌شود)
set -euo pipefail
cd "$(dirname "$0")"
docker compose down
