#!/usr/bin/env bash
# Sobe banco + app (schema e seed aplicados no start do app) e espera ficar saudável.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose up -d --build --wait
echo ""
echo "Catraca no ar:"
echo "  WEB: http://localhost:3000"
echo "  API: http://localhost:3000/api/partner"
