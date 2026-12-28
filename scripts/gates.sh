#!/usr/bin/env bash
# Gates: typecheck + testes automatizados, num Postgres descartável.
# O projeto compose leva o nome da pasta, para que worktrees paralelas rodem gates ao mesmo tempo sem colidir.
set -uo pipefail
cd "$(dirname "$0")/.."
SUFFIX=$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-\n' '-')
COMPOSE="docker compose -p catraca-gates-${SUFFIX} -f docker-compose.test.yml"
$COMPOSE up --build --abort-on-container-exit --exit-code-from tests
rc=$?
$COMPOSE down --remove-orphans --volumes >/dev/null 2>&1
if [[ $rc -eq 0 ]]; then echo "GATES: OK"; else echo "GATES: FALHOU (exit $rc)"; fi
exit $rc
