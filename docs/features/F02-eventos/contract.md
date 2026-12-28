# F02 — Contrato

## Pré-requisitos
- `bash scripts/down.sh --volumes && bash scripts/up.sh`; `WEB=http://localhost:3000`.
- Cookie jars: `A` = login de `organizador.a@catraca.dev` / `catraca123`; `B` = `organizador.b@catraca.dev`; `P` = `participante@catraca.dev`
  (`curl -s -c A -X POST -d 'email=…&password=catraca123' $WEB/login`).
- Data futura: `FUT=$(date -d '+30 days' +%Y-%m-%dT21:00)` (macOS: `date -v+30d +%Y-%m-%dT21:00`); passada: `PAST=$(date -d 'yesterday' +%Y-%m-%dT21:00)`.
- Avaliado na `main` após o merge da wave 2 (F02 + F03), para que o item cross-feature use o motor de vendas real.

## Itens
- **F02-C1 — Criar evento válido**: `curl -b A -X POST -d "name=E1&startsAt=$FUT&venue=Porão&capacity=2&price=100,00" $WEB/org/events`
  → 303 para `/org/events/evt_…`; `GET` dessa URL com `A` → 200 contendo `E1`, `rascunho`, `R$ 100,00`.
- **F02-C2 — Validação de campos (R01)**: POST com `capacity=0`, `capacity=1.5`, `price=0`, `price=abc`, `name=` → 422 com `class="error"` e nenhum evento novo em `/org`.
- **F02-C3 — Data passada rejeitada ao criar e ao editar (R01)**: POST com `startsAt=$PAST` → 422 com `A data de início precisa estar no futuro`;
  editar E1 com `startsAt=$PAST` → 422 com a mesma mensagem.
- **F02-C4 — Publicar (R02)**: evento nasce `rascunho`; `POST /org/events/:id/publish` → 303 e a página mostra `publicado`.
- **F02-C5 — Página de gestão com URL própria (R04)**: `/org/events/:id` contém formulário de edição (`action="/org/events/:id"`) e, para rascunho, o botão de publicar.
- **F02-C6 — Lotação vs vagas ocupadas (R03, R05)**: teste automatizado `F02-AC5` em `test/f02-events.test.ts` passa nos gates; e o teste de integração `CF-03` (item F02-C10).
- **F02-C7 — Preço não retroage (R03)**: teste automatizado `F02-AC6` passa (ingresso existente mantém `price_cents` após mudança de preço).
- **F02-C8 — Isolamento entre organizadores (R13)**: `curl -b B $WEB/org` não contém `E1`; `curl -b B $WEB/org/events/<id de E1>` → 404 sem `E1` nem `Porão`;
  `POST` de edição e de publicação de B no evento de A → 404 e o evento não muda.
- **F02-C9 — Cancelado não edita (R11)**: teste automatizado `F02-AC8` passa (evento com status `cancelled`: GET sem formulário de edição; POST de edição → 422 `Evento cancelado não pode ser editado`; publish → 422).
- **F02-C10 — CF-03 (F02↔F03)**: teste `CF-03` em `test/cf03-capacity.test.ts` passa nos gates: compras pendentes feitas por `purchaseTicket` (F03) ocupam vagas,
  a edição de F02 rejeita reduzir a lotação abaixo delas e aceita aumentar, e `availableSeats` (F03) reflete a nova lotação.
- **F02-C11 — CF-01 (F02←F01)**: login de A pela tela de F01 seguido de F02-C1 funciona; `curl -b P $WEB/org/events/new` → 403 e `curl $WEB/org/events/new` (visitante) → 302 para `/login`.
- **F02-C12 — Gates**: `bash scripts/gates.sh` → `GATES: OK`, incluindo os testes `F02-*`.

## Mapeamento
| Critério | Itens |
|----------|-------|
| F02-AC1 | F02-C1, F02-C2 |
| F02-AC2 | F02-C3 |
| F02-AC3 | F02-C4 |
| F02-AC4 | F02-C5 |
| F02-AC5 | F02-C6, F02-C10 |
| F02-AC6 | F02-C7 |
| F02-AC7 | F02-C8 |
| F02-AC8 | F02-C9 |
| CF-01 | F02-C11 |
| CF-03 | F02-C10 |
