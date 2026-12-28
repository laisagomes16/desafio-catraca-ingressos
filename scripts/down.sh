#!/usr/bin/env bash
# Derruba tudo que o up.sh iniciou. Use --volumes para apagar também os dados do banco.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${1:-}" == "--volumes" ]]; then
  docker compose down --remove-orphans --volumes
else
  docker compose down --remove-orphans
fi
# Garante que um eventual gates interrompido também não deixe nada rodando.
docker compose -f docker-compose.test.yml down --remove-orphans --volumes >/dev/null 2>&1 || true
