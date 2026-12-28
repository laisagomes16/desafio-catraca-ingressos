# F01 — Plano

1. Projeto Node 24 + TS (package.json ESM, tsconfig `noEmit` com `allowImportingTsExtensions`, `erasableSyntaxOnly`).
2. Dockerfile (node:24-alpine) e `docker-compose.yml` com db (healthcheck `pg_isready`) e app (healthcheck `/health`).
3. `schema.sql` completo + `db.ts` (pool, `withTx`, `migrate` com advisory lock).
4. `lib.ts` (IDs, códigos, dinheiro, datas, rótulos), `occupancy.ts`, `html.ts` (escape + layout com navegação por papel).
5. `auth.ts`: cadastro, login, logout, sessão, `requireUser/requireRole`, guarda global de `/org`.
6. `seed.ts` idempotente; `main.ts` (espera banco → migrate → seed → listen → worker).
7. Stubs de plugin por feature em `src/features/*` e registro em `server.ts`.
8. Scripts `up.sh`, `down.sh`, `gates.sh` e `docker-compose.test.yml`.
9. Testes `test/f01-platform.test.ts` + helpers.
10. AGENTS.md, CLAUDE.md (aponta para AGENTS.md), `docs/state.json`, protocolo de avaliação.
11. Verificar up → down → up manualmente e gates verdes; abrir PR.
