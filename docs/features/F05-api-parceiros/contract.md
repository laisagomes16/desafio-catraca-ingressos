# F05 — Contrato

## Pré-requisitos
- `bash scripts/down.sh --volumes && bash scripts/up.sh` (modo padrão); `API=http://localhost:3000`; `KEY=catraca-parceiro-demo-2026`.
- Eventos criados e publicados pelo organizador A via `/org` (jar `A`). Avaliado na `main` após o merge da wave 3.

## Itens
- **F05-C1 — 401 nas três rotas — CF-08**: para `GET $API/api/partner/events`, `POST $API/api/partner/events/<id>/purchases` (corpo válido) e
  `GET $API/api/partner/tickets/<id>`: sem cabeçalho e com `X-Api-Key: errada` → `401` e corpo exatamente `{"error":"unauthorized"}`;
  com `X-Api-Key: $KEY` (valor do README/harness) → não-401.
- **F05-C2 — Listagem (R02, R05) — CF-09**: evento rascunho não aparece; após publicar (lotação 2, R$ 100,00) aparece como
  `{"id":"evt_…","name":…,"startsAt":"…-03:00","priceCents":10000,"availableSeats":2}` — só essas 5 chaves.
- **F05-C3 — Compra 202 (R06)**: `POST …/purchases` `{"buyerEmail":"t2@example.com","cardNumber":"4000000000000004"}` → `202`
  `{"ticketId":"tkt_…","code":"<8>","status":"pending"}` (só essas chaves); a listagem passa a mostrar `availableSeats` decrementado.
- **F05-C4 — Erros da compra em ordem**: `cardNumber:"123"` → 422 `invalid_request`; sem `buyerEmail` → 422; `buyerEmail:"x"` → 422; JSON malformado → 422;
  evento inexistente com corpo válido → 404 `event_not_available`; evento inexistente com corpo inválido → 422 (ordem); rascunho → 404; sem vaga → 409 `sold_out`.
- **F05-C5 — Consulta de ingresso (R09)**: `GET …/tickets/<ticketId>` → `200 {"ticketId","code","eventId","status","checkedIn":false}`;
  `tkt_inexistente` → `404 {"error":"ticket_not_found"}`; ingresso comprado na vitrine (F04) também é consultável pelo seu id (obtido no teste automatizado `F05-AC4`).
- **F05-C6 — Gateway pela API (R05, R06, R08) — CF-10**: cartão `…0004` fica `pending` antes de 30 s e `declined` após 45 s, e `availableSeats` volta +1;
  cartão `…0001` fica `confirmed` em ≤ 5 s.
- **F05-C7 — Rajada concorrente (R07) — CF-11**: duas rodadas, cada uma em evento novo de lotação 5:
  `seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/partner/events/$E/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c`
  → exatamente `5 202` e `25 409`; listagem com `availableSeats` 0. Também o teste automatizado `F05-AC5`.
- **F05-C8 — Gates**: `bash scripts/gates.sh` → `GATES: OK`, incluindo `test/f05-partner.test.ts`.

## Mapeamento
| Critério | Itens |
|----------|-------|
| F05-AC1 | F05-C1 |
| F05-AC2 | F05-C2 |
| F05-AC3 | F05-C3, F05-C4 |
| F05-AC4 | F05-C5 |
| F05-AC5 | F05-C7 |
| CF-08 | F05-C1 |
| CF-09 | F05-C2 |
| CF-10 | F05-C3, F05-C6 |
| CF-11 | F05-C7 |
