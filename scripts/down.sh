#!/usr/bin/env bash
# Derruba tudo que o up.sh iniciou. Use --volumes para apagar também os dados do banco.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${1:-}" == "--volumes" ]]; then
  docker compose down --remove-orphans --volumes
else
  docker compose down --remove-orphans
fi
# Garante que um eventual gates interrompido (projetos catraca-gates-*) também não deixe nada rodando.
for p in $(docker ps -a --format '{{.Label "com.docker.compose.project"}}' | grep '^catraca-gates' | sort -u); do
  docker compose -p "$p" -f docker-compose.test.yml down --remove-orphans --volumes >/dev/null 2>&1 || true
done
