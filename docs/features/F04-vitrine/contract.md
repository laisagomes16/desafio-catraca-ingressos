# F04 — Contrato

## Pré-requisitos
- `bash scripts/down.sh --volumes && bash scripts/up.sh` (modo padrão, atrasos reais); `WEB=http://localhost:3000`; `API=$WEB`; `KEY=catraca-parceiro-demo-2026`.
- Cookie jars como no contrato de F02 (`A` organizador A, `P` participante da seed). Avaliado na `main` após o merge da wave 3.

## Itens
- **F04-C1 — Vitrine só com publicados (R02) — CF-05**: A cria E (rascunho) via `/org/events`; `curl -s $WEB/` (deslogado) não contém o nome de E;
  após `POST /org/events/:id/publish`, contém, com o preço (`R$ …`).
- **F04-C2 — Cadastro + compra na vitrine + Meus ingressos (R06, R08, R09) — CF-04, CF-06**: conta nova via `POST /signup` (jar `N`);
  `curl -b N -X POST -d cardNumber=4000000000000001 $WEB/events/<E>/purchase` → 303 `/me/tickets`; `curl -b N $WEB/me/tickets` logo em seguida contém
  o nome de E, `pendente` e um código de 8 caracteres; após ≤ 5 s (repetir a cada 1 s) contém `confirmado`. `curl -b P $WEB/me/tickets` não contém esse código.
- **F04-C3 — Visitante e organizador não compram**: `curl -X POST -d cardNumber=4000000000000001 $WEB/events/<E>/purchase` sem cookie → 302 para `/login`;
  com cookie `A` → 403. `GET /events/<E>` deslogado mostra `Entre para comprar`.
- **F04-C4 — Ingressos esgotados (R07) — CF-07**: evento de lotação 1; compra pela API com cartão `4000000000000004` (pendente lento) → 202;
  `curl -b N $WEB/events/<E>` contém `Ingressos esgotados` e não contém o formulário `cardNumber`; `POST …/purchase` com `N` → 409 contendo `Ingressos esgotados`.
- **F04-C5 — Recusa devolve a vaga na vitrine (R05, R08) — CF-07**: evento de lotação 1; compra na vitrine com `4000000000000002`; durante a pendência a página mostra
  `Ingressos esgotados`; após ≤ 6 s o ingresso aparece `recusado` em Meus ingressos e a página do evento volta a mostrar o formulário de compra.
- **F04-C6 — Cartão inválido**: `POST …/purchase` com `cardNumber=123` → 422 contendo `Número de cartão inválido` e Meus ingressos não ganha linha.
- **F04-C7 — Evento indisponível**: `GET /events/<rascunho>` e `GET /events/evt_inexistente` → 404.
- **F04-C8 — Gates**: `bash scripts/gates.sh` → `GATES: OK`, incluindo `test/f04-storefront.test.ts`.

## Mapeamento
| Critério | Itens |
|----------|-------|
| F04-AC1 | F04-C1 |
| F04-AC2 | F04-C2, F04-C3 |
| F04-AC3 | F04-C2 |
| F04-AC4 | F04-C4 |
| F04-AC5 | F04-C6, F04-C7 |
| CF-04 | F04-C2 |
| CF-05 | F04-C1 |
| CF-06 | F04-C2 |
| CF-07 | F04-C4, F04-C5 |
