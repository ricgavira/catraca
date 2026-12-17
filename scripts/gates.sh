#!/usr/bin/env bash
# Tipos, lint e testes em containers descartáveis; não toca no ambiente de up.sh.
set -euo pipefail
cd "$(dirname "$0")/.."

compose=(docker compose -p "catraca-gates-$$" -f compose.gates.yaml)

cleanup() {
  "${compose[@]}" down --volumes --remove-orphans --rmi local >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" run --rm --build gates
