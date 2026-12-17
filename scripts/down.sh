#!/usr/bin/env bash
# Derruba tudo que up.sh iniciou. O volume do banco é mantido.
set -euo pipefail
cd "$(dirname "$0")/.."

docker compose down --remove-orphans
