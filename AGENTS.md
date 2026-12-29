# AGENTS.md — porta de entrada dos agentes

Catraca: venda de ingressos (vitrine, participante, organizador, API de parceiros, gateway simulado).
Leia isto antes de qualquer tarefa. O brief da fundadora está resumido no PRD (`docs/prd.md`, regras R01–R13).

## Comandos

| O quê | Comando |
|-------|---------|
| Subir tudo (build, schema, seed) | `bash scripts/up.sh` (ou `npm run up`) |
| Derrubar tudo | `bash scripts/down.sh` (`--volumes` apaga o banco) |
| Gates (typecheck + testes) | `bash scripts/gates.sh` (ou `npm run gates`) |
| Fluxo do avaliador ponta a ponta (com o produto no ar; criado na integração final) | `bash scripts/flow.sh` |

Produto em `http://localhost:3000`; API de parceiros em `http://localhost:3000/api/partner`.
Chave de parceiro padrão: `catraca-parceiro-demo-2026`. Credenciais da seed: ver README.

Os gates rodam num Postgres descartável (projeto compose `catraca-gates-<pasta>`, um por worktree), com `GATEWAY_DELAY_SCALE=0.01`.
O modo padrão (`up.sh`) usa sempre os atrasos reais do brief (escala 1). Não mude isso.

## Stack e layout

- Node 24 + TypeScript executado direto (type stripping, sem build). `tsc --noEmit` só para typecheck.
  Use só sintaxe apagável: nada de `enum`, `namespace` ou parameter properties; imports com extensão `.ts`.
- Fastify 5, `pg`, PostgreSQL 17. HTML renderizado no servidor com o tag `html` de `src/html.ts` (escapa por padrão).
- Testes: `node:test` em `test/*.test.ts`, usando `setupTestApp()` / `login()` / `form()` de `test/helpers.ts`.

```
src/
  main.ts        subida: espera banco, migrate, seed, app, worker do gateway
  server.ts      buildApp(): registra um plugin por feature
  schema.sql     schema completo (F01) — features não criam tabelas novas sem atualizar o PRD
  db.ts          pool, withTx(), migrate()
  auth.ts        sessão, cadastro/login/logout, requireUser/requireRole, guarda de /org (R13)
  html.ts lib.ts occupancy.ts seed.ts config.ts
  features/
    events/      F02 gestão de eventos
    sales/       F03 motor de vendas + gateway simulado
    storefront/  F04 vitrine e Meus ingressos
    partner/     F05 API de parceiros
    operations/  F06 check-in, cancelamento, painel
test/            testes por feature: fNN-*.test.ts
```

## Regras do projeto

1. **Spec-driven**: implemente o que está em `docs/features/<FNN>/spec.md` e `plan.md`; o aceite é o `contract.md`.
   Mudou uma decisão? Atualize a spec no mesmo commit.
2. **Cada feature mexe nos próprios arquivos** (`src/features/<pasta>/`, `test/fNN-*.test.ts`, `docs/features/<FNN>/`).
   Mudanças em arquivos compartilhados (`schema.sql`, `server.ts`, `html.ts`, `lib.ts`) devem ser mínimas e justificadas na spec.
3. **Quem implementa não avalia.** A avaliação é feita por um agente de contexto limpo, contra o contrato, e gera um
   relatório novo em `docs/features/<FNN>/reports/AAAA-MM-DD-HHMM-<commit>.md`. Relatórios commitados nunca são editados.
4. **Estado**: `docs/state.json` registra status e relatório mais recente de cada feature. Atualize ao mudar o status.
5. **Gates verdes antes de abrir PR.** Um PR por feature; branch `feat/<fnn>-<nome>`.
6. **Concorrência (R07)**: toda compra, cancelamento e mudança de lotação trava a linha do evento
   (`SELECT … FOR UPDATE`) dentro de `withTx`. Nunca conte vagas fora dessa transação para decidir.
7. **Gateway (R08/R11)**: respostas do gateway só alteram ingressos ainda `pending` (`WHERE status = 'pending'`).
8. Mensagens exibidas ao usuário seguem o texto exato do brief (ex.: `Ingressos esgotados`, mensagens de R10).

## Mapa dos artefatos

- PRD (features, provides/consumes, grafo, waves, critérios, fora de escopo): `docs/prd.md`
- Por feature: `docs/features/<FNN-nome>/` → `spec.md`, `plan.md`, `contract.md`, `reports/`
  - F01 `docs/features/F01-plataforma/` · F02 `docs/features/F02-eventos/` · F03 `docs/features/F03-vendas/`
  - F04 `docs/features/F04-vitrine/` · F05 `docs/features/F05-api-parceiros/` · F06 `docs/features/F06-operacao/`
- Estado do projeto: `docs/state.json`
- Protocolo de avaliação (instruções do agente avaliador): `docs/evaluation-protocol.md`
- README (como rodar, credenciais, decisões, PRs da wave paralela): `README.md`
