#!/usr/bin/env bash
# Gates: typecheck + testes automatizados, num Postgres descartável (projeto catraca-gates).
set -uo pipefail
cd "$(dirname "$0")/.."
COMPOSE="docker compose -f docker-compose.test.yml"
$COMPOSE up --build --abort-on-container-exit --exit-code-from tests
rc=$?
$COMPOSE down --remove-orphans --volumes >/dev/null 2>&1
if [[ $rc -eq 0 ]]; then echo "GATES: OK"; else echo "GATES: FALHOU (exit $rc)"; fi
exit $rc
