#!/usr/bin/env bash
# وضعیت سرویس‌ها (Go-only)
cd "$(dirname "$0")"
docker compose ps
PORT="${BACKEND_GO_PORT:-8090}"
echo "  backend-go /api/v2/health → HTTP $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/api/v2/health" || echo down)"
