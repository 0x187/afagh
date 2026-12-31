#!/usr/bin/env bash
# نصب با Docker (Go-only) — میان‌بُر install.sh
set -euo pipefail
cd "$(dirname "$0")"
exec ./install.sh "$@"
