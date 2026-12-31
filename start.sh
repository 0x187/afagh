#!/usr/bin/env bash
# اجرای سامانه (Go-only) با Docker Compose
set -euo pipefail
cd "$(dirname "$0")"
docker compose up -d
echo "✓ http://127.0.0.1:${BACKEND_GO_PORT:-8090}/app/"
