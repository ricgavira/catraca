#!/usr/bin/env bash
# Sobe app e banco, migra, carrega a seed e espera ficar saudável.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker compose up -d --build --wait; then
  docker compose logs --tail=50 >&2
  exit 1
fi
echo "Catraca no ar em http://localhost:${CATRACA_PORT:-3000}"
