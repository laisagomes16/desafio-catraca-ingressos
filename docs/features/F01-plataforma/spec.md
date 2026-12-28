# F01 — Plataforma base (spec)

PRD: `docs/prd.md` §3 F01. Wave 1. Consome: nada.

## Objetivo
Dar a todas as outras features um ambiente que sobe com um comando, um schema completo, contas/sessão, layout HTML,
utilitários e uma seed idempotente — e o harness (up/down/gates, AGENTS.md) que agentes e avaliadores usam.

## Decisões técnicas
- **Runtime**: Node 24 executando TypeScript direto (type stripping). Sem etapa de build; `tsc --noEmit` é gate.
- **Web**: Fastify 5 + `@fastify/formbody`; HTML no servidor com template tag que escapa por padrão (`src/html.ts`).
  Sem front-end JS: formulários HTML puros (o avaliador recarrega a página — fora de escopo tempo real).
- **Banco**: PostgreSQL 17 em container. `src/schema.sql` com `CREATE TABLE IF NOT EXISTS` aplicado a cada subida sob
  `pg_advisory_xact_lock` — subir de novo nunca falha. Schema inteiro (users, sessions, events, tickets) nasce aqui para que
  F02/F03 (paralelas) não criem migrações concorrentes.
- **Contas**: `users.role ∈ {participant, organizer}`. Senha com `scrypt` (node:crypto, salt aleatório).
  Sessão: token aleatório de 32 bytes em `sessions`, cookie `catraca_sid` HttpOnly SameSite=Lax.
  Cadastro só cria `participant` (organizador vem da seed). E-mail normalizado para minúsculas; duplicado → 409.
- **Guarda de /org (R13)**: hook global `onRequest` (via `fastify-plugin`) — visitante em `/org*` → 302 para `/login?next=…`;
  participante → 403. As features ainda checam **posse** do evento (F02/F06).
- **Seed**: `organizador.a@catraca.dev`, `organizador.b@catraca.dev`, `participante@catraca.dev`, senha `catraca123`;
  `INSERT … ON CONFLICT (email) DO UPDATE` → idempotente, roda em toda subida.
- **IDs**: `evt_`/`tkt_`/`usr_` + 10 caracteres base36. **Código de ingresso**: 8 caracteres de `A–Z2–9` sem ambíguos;
  unicidade pelo `UNIQUE(code)` (F03 faz retry em colisão).
- **Datas**: fuso fixo `-03:00` (America/Sao_Paulo, sem horário de verão). `parseLocalDateTime` aceita `datetime-local`.
  API usa `formatApiDate` → `2026-12-05T21:00:00-03:00`.
- **Dinheiro**: centavos inteiros; `parseBRLToCents` aceita `150`, `150,00`, `150.00`; `formatBRL` → `R$ 350,00`.
- **Vagas ocupadas**: `occupiedSeats(db, eventId)` em `src/occupancy.ts` (pendentes + confirmados, R05).
- **Extensão por feature**: `server.ts` registra um plugin por feature; F01 cria stubs vazios em `src/features/*` para que
  as waves seguintes só editem os próprios arquivos.
- **Harness**: `docker-compose.yml` (projeto `catraca`: db + app, porta 3000, healthchecks, `up --wait`);
  `docker-compose.test.yml` (projeto `catraca-gates`, banco em tmpfs, `GATEWAY_DELAY_SCALE=0.01`).
  `down.sh` derruba os dois projetos. Banco não expõe porta ao host.
- **Variáveis**: `PARTNER_API_KEY` (padrão `catraca-parceiro-demo-2026`), `GATEWAY_DELAY_SCALE` (padrão 1),
  `WORKER_INTERVAL_MS` (padrão 250). Nenhuma chave de pagamento existe.

## Interfaces providas
`withTx`, `pool`, `migrate` (`db.ts`); `authPlugin`, `requireUser`, `requireRole`, `SessionUser` (`auth.ts`);
`html`, `raw`, `sendPage`, `layout` (`html.ts`); `newId`, `newTicketCode`, `formatBRL`, `parseBRLToCents`,
`parseLocalDateTime`, `formatApiDate`, `formatInputDate`, `formatDisplayDate`, `TICKET_STATUS_LABEL`, `EVENT_STATUS_LABEL`,
`EMAIL_RE` (`lib.ts`); `occupiedSeats` (`occupancy.ts`); `seed`, `SEED_USERS`; `setupTestApp`, `login`, `form`, `waitFor` (testes).
