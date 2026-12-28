# F06 — Contrato

## Pré-requisitos
- `bash scripts/down.sh --volumes && bash scripts/up.sh` (modo padrão); `WEB=$API=http://localhost:3000`; `KEY=catraca-parceiro-demo-2026`.
- Jars `A`, `B`, `P` (seed) e `N` (participante novo). Compras pela vitrine (F04) e pela API (F05). Avaliado na `main` após o merge da wave 3.
- Ler um número do painel: `curl -s -b A $WEB/org/events/$E | grep -o 'data-metric="confirmed">[^<]*'`.

## Itens
- **F06-C1 — Mensagens de check-in (R10) — CF-14**: E1 publicado (lotação 3); C1 = compra na vitrine com `…0001` (confirmado), C2 = compra pela API com `…0004` (pendente);
  E2 de B com ingresso C3 confirmado. `curl -b A -X POST -d code=<X> $WEB/org/events/$E1/checkin`:
  C1 → `Entrada liberada`; C1 de novo → `Ingresso já utilizado`; C2 → `Ingresso não confirmado`; `ZZZZZZZZ` → `Ingresso inválido para este evento`;
  C3 → `Ingresso inválido para este evento`. Depois, `GET /api/partner/tickets/<id de C1>` → `"checkedIn":true`.
- **F06-C2 — Evento cancelado no check-in (R10)**: em evento cancelado com ingresso que era confirmado (agora estornado), o código → `Evento cancelado`.
- **F06-C3 — Cancelamento e transição dos ingressos (R11) — CF-15**: E3 publicado (lotação 5): T5 pela API com `…0003`, T6 com `…0001`; T6 `confirmed`;
  antes de 30 s de T5, `curl -b A -X POST $WEB/org/events/$E3/cancel` → 303. Em ≤ 10 s: T6 `refunded`, T5 `cancelled` (via `GET …/tickets`).
  Passados 45 s de T5, T5 continua `cancelled`.
- **F06-C4 — Evento cancelado sai de cena (R11) — CF-13**: após F06-C3: E3 fora de `GET /` e de `GET /api/partner/events`; compra pela API → 404 `event_not_available`;
  a página de gestão não tem formulário de edição nem botão de cancelar; `POST /org/events/$E3` (edição) → 422; `POST …/publish` → 422; `POST …/cancel` de novo → 422.
- **F06-C5 — Painel (R12, R03) — CF-16**: fluxo do avaliador passo 9: E1 (lotação 2, R$ 100) com 1 confirmado na vitrine (R$ 100) e 1 confirmado pela API (R$ 100) após uma recusa;
  A muda preço para 150,00 e lotação para 3; terceira compra pela API confirmada → painel `Confirmados 3`, `Pendentes 0`, `Check-ins 0`, `Vagas disponíveis 0`,
  `Receita R$ 350,00`, `Estornados 0`. Após o check-in de C1: `Check-ins 1`. Painel de E3 após F06-C3/45 s: `Confirmados 0`, `Pendentes 0`, `Check-ins 0`,
  `Vagas disponíveis 0`, `Receita R$ 0,00`, `Estornados 1`.
- **F06-C6 — Isolamento (R13) — CF-12**: `curl -b B $WEB/org/events/$E1` → 404 sem nome, números ou códigos de E1; `POST …/checkin` e `POST …/cancel` de B em E1 → 404
  e nada muda; com `P` → 403; deslogado → 302 `/login`.
- **F06-C7 — Seções na página de gestão de F02 (R04) — CF-13**: `GET /org/events/$E1` com A contém `id="painel"`, `id="checkin"`, `id="cancelar"` além do formulário de edição de F02.
- **F06-C8 — Gates**: `bash scripts/gates.sh` → `GATES: OK`, incluindo `test/f06-operations.test.ts`.

## Mapeamento
| Critério | Itens |
|----------|-------|
| F06-AC1 | F06-C1, F06-C2 |
| F06-AC2 | F06-C3 |
| F06-AC3 | F06-C4 |
| F06-AC4 | F06-C5 |
| F06-AC5 | F06-C6 |
| CF-12 | F06-C6 |
| CF-13 | F06-C4, F06-C7 |
| CF-14 | F06-C1 |
| CF-15 | F06-C3 |
| CF-16 | F06-C5 |
