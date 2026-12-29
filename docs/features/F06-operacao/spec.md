# F06 — Operação do evento: check-in, cancelamento e painel (spec)

PRD: §3 F06. Wave 3. Regras: R03 (receita), R04, R10, R11, R12, R13.
Consome: F01 (guarda de `/org`, `withTx`, `html`, `formatBRL`), F02 (`getOwnedEvent`, `registerManagementSection`, `renderManagementPage`, `EventRecord`),
F03 (`getTicketByCode`, `cancelEventTickets`, `availableSeats`).

## Arquivos
- `src/features/operations/routes.ts` (substitui o stub), `src/features/operations/dashboard.ts` (consulta do painel), `test/f06-operations.test.ts`.

## Seções registradas na página de gestão (via `registerManagementSection`, nesta ordem)
1. **Painel** (`<section id="painel">`): tabela com as linhas exatas `Confirmados`, `Pendentes`, `Check-ins`, `Vagas disponíveis`, `Receita`, `Estornados`;
   cada valor em `<td data-metric="confirmed|pending|checkins|available|revenue|refunded">`. Receita com `formatBRL`.
2. **Check-in** (`<section id="checkin">`): formulário `POST /org/events/:id/checkin` com campo `code`. Continua disponível em evento cancelado (vale a lista de R10).
3. **Cancelar evento** (`<section id="cancelar">`): só para `published`: botão `POST /org/events/:id/cancel` ("Cancelar evento — irreversível").
   Cancelado: mostra "Evento cancelado em <data>".

## Painel (R12) — uma consulta agregada
```sql
SELECT count(*) FILTER (WHERE status='confirmed')                              AS confirmed,
       count(*) FILTER (WHERE status='pending')                                AS pending,
       count(*) FILTER (WHERE status='confirmed' AND checked_in_at IS NOT NULL) AS checkins,
       coalesce(sum(price_cents) FILTER (WHERE status='confirmed'), 0)         AS revenue_cents,
       count(*) FILTER (WHERE status='refunded')                               AS refunded
FROM tickets WHERE event_id = $1
```
`available = availableSeats(db, id)` (0 em cancelado). Conta vendas dos dois canais (vitrine e API) porque lê a tabela inteira.
Receita usa o `price_cents` gravado em cada ingresso — preço vigente na compra (R03).

## Check-in (R10) — `POST /org/events/:id/checkin`
Posse: `getOwnedEvent(org.id, id)`; nulo → 404 sem dados (R13). Código normalizado (`trim`, maiúsculas). Em `withTx`, com `SELECT … FOR UPDATE` no evento
e no ingresso, a primeira condição verdadeira define a mensagem:
1. ingresso inexistente ou `ticket.eventId ≠ event.id` → `Ingresso inválido para este evento`
2. evento `cancelled` → `Evento cancelado`
3. `ticket.status ≠ 'confirmed'` → `Ingresso não confirmado`
4. `checked_in_at` preenchido → `Ingresso já utilizado`
5. senão grava `checked_in_at = now()` → `Entrada liberada`
Resposta: 200 com `renderManagementPage(…, { flash: mensagem })` (a mensagem aparece em `<p class="message" id="flash">`).

## Cancelamento (R11) — `POST /org/events/:id/cancel`
Posse como acima. Em `withTx`: `SELECT … FOR UPDATE` no evento (mesmo lock das compras de F03 → nenhuma compra entra depois);
se `status ≠ 'published'` → 422 "Só eventos publicados podem ser cancelados"; senão `status='cancelled', cancelled_at=now()` e
`cancelEventTickets(tx, id)` — confirmados → estornados, pendentes → cancelados **na mesma transação** (bem antes dos 10 s).
Respostas tardias do gateway são ignoradas por F03 (`WHERE status='pending'`). Irreversível: F02 já bloqueia editar/publicar cancelado.
Sucesso → 303 para `/org/events/:id`.

## Notas de implementação
- As três seções são registradas uma única vez por processo (flag em `routes.ts`), mesmo que `operationsPlugin` seja registrado em vários apps (testes);
  o registro de F02 é global ao módulo.
- Rascunho: a seção `cancelar` mostra só o aviso "Só eventos publicados podem ser cancelados" (sem botão). Cancelar não publicado → 422 com a página de gestão e essa mensagem.
- Check-in com código vazio → `Ingresso inválido para este evento` (1ª condição de R10).
- Nenhum arquivo compartilhado foi alterado.
