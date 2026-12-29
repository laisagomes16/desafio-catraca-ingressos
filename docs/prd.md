# PRD — Catraca

Produto de venda de ingressos com vitrine pública, área de participante, área de organizador e API de parceiros, com gateway de pagamento simulado e assíncrono. Este PRD transforma o brief da fundadora (regras R01–R13, contrato fixo da API de parceiros e gateway simulado) em features implementáveis em paralelo.

## 1. Personas

- **Visitante**: sem login, vê a vitrine.
- **Participante**: cadastra-se (nome, e-mail, senha), entra, sai, compra e vê "Meus ingressos".
- **Organizador**: contas vindas da seed; cria e opera os próprios eventos.
- **Parceiro**: sistema externo autenticado por `X-Api-Key`.

## 2. Glossário de domínio

- Status de ingresso (rótulo / valor): pendente `pending`, confirmado `confirmed`, recusado `declined`, cancelado `cancelled`, estornado `refunded`. `checkedIn` é um campo à parte.
- Status de evento: `draft` (rascunho), `published` (publicado), `cancelled` (cancelado).
- **Vagas ocupadas** = ingressos `pending` + `confirmed`. **Vagas disponíveis** = lotação − ocupadas; 0 se o evento está cancelado (R05).

## 3. Features

| ID | Nome | Wave |
|----|------|------|
| F01 | Plataforma base: harness, schema, contas, sessão e seed | 1 |
| F02 | Gestão de eventos do organizador | 2 |
| F03 | Motor de vendas e gateway simulado | 2 |
| F04 | Vitrine e compra do participante | 3 |
| F05 | API de parceiros | 3 |
| F06 | Operação do evento: check-in, cancelamento e painel | 3 |

### F01 — Plataforma base

Provê:
- `P-F01-harness`: `scripts/up.sh`, `scripts/down.sh`, `scripts/gates.sh`, Docker Compose, AGENTS.md.
- `P-F01-schema`: schema completo do banco (`users`, `sessions`, `events`, `tickets`) aplicado na subida, para que as features das waves 2 e 3 não precisem de migrações concorrentes.
- `P-F01-auth`: cadastro de participante, login, logout, sessão por cookie, helpers `requireUser`, `requireRole('organizer')`, `currentUser`.
- `P-F01-layout`: layout HTML, escape, utilitários de dinheiro e data (fuso `-03:00`), geradores de ID (`evt_…`, `tkt_…`) e de código de ingresso.
- `P-F01-occupancy`: consulta canônica `occupiedSeats(db, eventId)` (pendentes + confirmados — R05), usada por F02 e F03.
- `P-F01-seed`: seed idempotente com organizador A, organizador B e um participante.
- `P-F01-test`: utilitários de teste (app de teste, banco limpo, login em teste).

Consome: nada.

### F02 — Gestão de eventos

Provê:
- `P-F02-org-area`: área `/org` (lista dos próprios eventos), criação, página de gestão `/org/events/:id` com edição e publicação.
- `P-F02-event-repo`: funções `getEvent`, `listPublishedEvents`, `getOwnedEvent(orgId, id)` (retorna nulo para evento de outro organizador).
- `P-F02-mgmt-slots`: pontos de extensão na página de gestão onde F06 insere check-in, cancelamento e painel.

Consome: `P-F01-schema`, `P-F01-auth`, `P-F01-layout`, `P-F01-seed`, `P-F01-occupancy` (para validar redução de lotação — R03).

> Observação: a validação de lotação (R03) usa a contagem de vagas ocupadas de F03. Para manter F02 e F03 paralelas, F01 provê a consulta SQL canônica de vagas ocupadas (`occupiedSeats`), e F03 a usa no cálculo de disponibilidade. A dependência de F02 é, portanto, com F01; a coerência com F03 é coberta por CF-03.

### F03 — Motor de vendas e gateway simulado

Provê:
- `P-F03-purchase`: `purchaseTicket({eventId, buyerEmail, userId?, cardNumber, channel})` que cria o ingresso `pending` de forma atômica, respeitando lotação sob concorrência, e responde sem esperar o gateway. Erros tipados: `invalid_request`, `event_not_available`, `sold_out`.
- `P-F03-gateway`: gateway simulado (finais 0001–0004 e demais) com atraso configurável por `GATEWAY_DELAY_SCALE` (padrão 1) e worker que aplica a resposta somente a ingressos ainda `pending`.
- `P-F03-availability`: `availableSeats(event)` e `occupiedSeats(eventId)` conforme R05.
- `P-F03-tickets`: `getTicket(id)`, `getTicketByCode(code)`, `listTicketsByUser(userId)`.
- `P-F03-cancel-tickets`: `cancelEventTickets(tx, eventId)` — confirmados → estornados, pendentes → cancelados.

Consome: `P-F01-schema`, `P-F01-layout`, `P-F01-occupancy`.

### F04 — Vitrine e compra do participante

Provê: vitrine `/` (eventos publicados e não cancelados), página do evento `/events/:id` com compra, "Ingressos esgotados", "Meus ingressos" `/me/tickets`.

Consome: `P-F01-auth`, `P-F01-layout`, `P-F02-event-repo`, `P-F03-purchase`, `P-F03-availability`, `P-F03-tickets`.

### F05 — API de parceiros

Provê: `GET /api/partner/events`, `POST /api/partner/events/:id/purchases`, `GET /api/partner/tickets/:id`, com o contrato fixo do brief e autenticação por `X-Api-Key`.

Consome: `P-F01-harness` (variável `PARTNER_API_KEY`), `P-F02-event-repo`, `P-F03-purchase`, `P-F03-availability`, `P-F03-tickets`.

### F06 — Operação do evento

Provê: check-in (R10), cancelamento (R11) e painel (R12) na página de gestão.

Consome: `P-F01-auth`, `P-F02-org-area`, `P-F02-mgmt-slots`, `P-F02-event-repo`, `P-F03-tickets`, `P-F03-cancel-tickets`, `P-F03-availability`.

## 4. Grafo de dependências

```
F01 ──► F02 ──► F04
 │  └─► F03 ──► F04
 │        ├──► F05
 │        └──► F06
 │  F02 ──► F05
 │  F02 ──► F06
 └──────► F04, F05, F06
```

Arestas (consumidora ← provedora):

| Aresta | O que atravessa | Critério cross-feature |
|--------|-----------------|------------------------|
| E1: F02 ← F01 | auth/role organizador, schema, layout | CF-01 |
| E2: F03 ← F01 | schema, IDs/códigos | CF-02 |
| E3: F04 ← F01 | cadastro/login de participante | CF-04 |
| E4: F04 ← F02 | eventos publicados | CF-05 |
| E5: F04 ← F03 | compra, disponibilidade, ingressos | CF-06, CF-07 |
| E6: F05 ← F01 | chave de parceiro do ambiente | CF-08 |
| E7: F05 ← F02 | eventos publicados | CF-09 |
| E8: F05 ← F03 | compra, disponibilidade, ingressos | CF-10, CF-11 |
| E9: F06 ← F01 | role organizador e isolamento | CF-12 |
| E10: F06 ← F02 | página de gestão e posse do evento | CF-13 |
| E11: F06 ← F03 | ingressos, cancelamento, disponibilidade | CF-14, CF-15, CF-16 |
| E12: F02 ↔ F03 (coerência de vagas, via F01) | vagas ocupadas usadas por R03 e R05 | CF-03 |

## 5. Waves

- **Wave 1**: F01.
- **Wave 2 (paralela)**: F02 e F03 — dependem só de F01.
- **Wave 3 (paralela)**: F04, F05 e F06 — dependem de F01, F02 e F03.

## 6. Critérios de aceite por feature

### F01
- **F01-AC1**: `scripts/up.sh` em clone limpo sobe banco e app, aplica schema e seed; `GET /` responde 200 em `http://localhost:3000`.
- **F01-AC2**: rodar `scripts/down.sh` e depois `scripts/up.sh` de novo funciona, inclusive a seed (idempotente).
- **F01-AC3**: `scripts/down.sh` encerra tudo: porta 3000 não responde e `docker ps` não lista containers do projeto.
- **F01-AC4**: `scripts/gates.sh` roda typecheck e testes automatizados e sai com 0.
- **F01-AC5**: participante cria conta (nome, e-mail, senha), entra e sai; e-mail duplicado é rejeitado.
- **F01-AC6**: as contas da seed (organizador A, organizador B, participante) entram com as credenciais do README.
- **F01-AC7**: visitante e participante que acessam `/org` não chegam à área de organizador (redirecionados ao login / 403) (R13).
- **F01-AC8**: o modo padrão não exige nenhuma chave de pagamento; AGENTS.md tem comandos e mapa de artefatos e CLAUDE.md aponta para ele.

### F02
- **F02-AC1**: organizador cria evento com nome, data/hora, local, lotação (inteiro ≥ 1) e preço (> 0); valores inválidos são rejeitados (R01).
- **F02-AC2**: data de início no passado é rejeitada ao criar e ao editar (R01).
- **F02-AC3**: evento nasce rascunho; publicar muda o status para publicado (R02).
- **F02-AC4**: cada evento tem página de gestão em `/org/events/:id` com edição e publicação (R04).
- **F02-AC5**: reduzir a lotação abaixo das vagas ocupadas é rejeitado; aumentar é aceito (R03, R05).
- **F02-AC6**: mudar o preço não altera o preço gravado em ingressos já comprados (R03).
- **F02-AC7**: a lista `/org` mostra só os eventos do organizador logado; a página de gestão de evento de outro organizador responde 404 sem nenhum dado do evento (R13).
- **F02-AC8**: evento cancelado não pode ser editado nem republicado (R11).

### F03
- **F03-AC1**: compra cria ingresso `pending`, com código único de 8 caracteres e preço vigente, e retorna sem esperar o gateway (R06, R09).
- **F03-AC2**: ingresso `pending` ocupa vaga; vagas disponíveis = lotação − (pendentes + confirmados); evento cancelado tem 0 (R05).
- **F03-AC3**: gateway simulado: 0001 aprova em 2–5 s, 0002 recusa em 2–5 s, 0003 aprova em 30–40 s, 0004 recusa em 30–40 s, outro final recusa em 2–5 s; atraso escalável só por variável de ambiente de teste (R08).
- **F03-AC4**: aprovação → `confirmed`; recusa → `declined` e a vaga é liberada (R08).
- **F03-AC5**: cartão que não tem 16 dígitos é rejeitado antes de criar o ingresso.
- **F03-AC6**: sem vaga, `sold_out`; com 30 compras simultâneas em evento de lotação 5, exatamente 5 sucessos, repetido em vários eventos (R07).
- **F03-AC7**: evento rascunho, cancelado ou inexistente → `event_not_available` (R02).
- **F03-AC8**: `cancelEventTickets` muda confirmados para `refunded` e pendentes para `cancelled`; resposta do gateway posterior não muda o status (R11).

### F04
- **F04-AC1**: a vitrine lista só eventos publicados e não cancelados (R02).
- **F04-AC2**: participante logado compra na página do evento com cartão; visitante é levado ao login.
- **F04-AC3**: "Meus ingressos" mostra evento, status (rótulo em português) e código de cada ingresso do participante (R09).
- **F04-AC4**: sem vaga, a página do evento exibe "Ingressos esgotados" no lugar da compra, e uma tentativa de compra também responde "Ingressos esgotados" (R07).
- **F04-AC5**: cartão inválido mostra erro e não cria ingresso.

### F05
- **F05-AC1**: as três rotas exigem `X-Api-Key`; sem ou com chave errada → 401 `{"error":"unauthorized"}`.
- **F05-AC2**: `GET /api/partner/events` lista publicados e não cancelados com `id`, `name`, `startsAt`, `priceCents`, `availableSeats` (R02, R05).
- **F05-AC3**: `POST …/purchases` responde 202 `{ticketId, code, status:"pending"}`; erros na ordem 422 `invalid_request`, 404 `event_not_available`, 409 `sold_out` (R06, R07).
- **F05-AC4**: `GET /api/partner/tickets/:id` responde `{ticketId, code, eventId, status, checkedIn}` para ingresso de qualquer canal; inexistente → 404 `ticket_not_found` (R09).
- **F05-AC5**: 30 compras simultâneas pela API em evento de lotação 5 → exatamente 5×202 e 25×409, em duas rodadas (R07).

### F06
- **F06-AC1**: check-in na página de gestão exibe, na ordem de precedência de R10: "Ingresso inválido para este evento", "Evento cancelado", "Ingresso não confirmado", "Ingresso já utilizado", "Entrada liberada" (R10).
- **F06-AC2**: o organizador cancela evento publicado; o cancelamento é irreversível; ingressos confirmados → estornados e pendentes → cancelados em até 10 s (R11).
- **F06-AC3**: depois do cancelamento a página de gestão não oferece edição nem publicação e o POST de edição é rejeitado (R11).
- **F06-AC4**: o painel mostra Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita (soma dos preços gravados nos confirmados) e Estornados (R12, R03).
- **F06-AC5**: check-in, cancelamento e painel de evento de outro organizador respondem 404 sem dados (R13).

## 7. Critérios cross-feature

- **CF-01 (E1, F02←F01)**: um organizador da seed faz login pela tela de F01 e cria um evento em `/org` de F02; o participante da seed não acessa `/org/events/new` (R13).
- **CF-02 (E2, F03←F01)**: ingressos criados por F03 são gravados no schema de F01 com ID `tkt_…` e código único de 8 caracteres gerado pelo utilitário de F01 (R09).
- **CF-03 (E12, F02/F03)**: depois de compras pendentes feitas por F03, F02 rejeita reduzir a lotação abaixo das vagas ocupadas e aceita aumentar; a disponibilidade calculada por F03 reflete a nova lotação (R03, R05).
- **CF-04 (E3, F04←F01)**: participante recém-cadastrado pela tela de F01 compra na vitrine de F04 e o ingresso aparece em "Meus ingressos" dele, e não no de outro participante (R09).
- **CF-05 (E4, F04←F02)**: evento criado em F02 fica fora da vitrine enquanto rascunho e aparece depois de publicado (R02).
- **CF-06 (E5, F04←F03)**: compra na vitrine com 0001 aparece pendente e fica confirmada em até 5 s em "Meus ingressos" (R06, R08, R09).
- **CF-07 (E5, F04←F03)**: quando F03 reporta 0 vagas (incluindo pendentes), a vitrine exibe "Ingressos esgotados"; após recusa do gateway, a vaga volta e a compra reaparece (R05, R07, R08).
- **CF-08 (E6, F05←F01)**: a chave `PARTNER_API_KEY` configurada pelo harness de F01 (valor do README) autoriza as rotas; outra chave não (R— contrato da API).
- **CF-09 (E7, F05←F02)**: evento rascunho de F02 não aparece em `GET /api/partner/events`; publicado aparece com `availableSeats` = lotação e `priceCents` do preço (R02).
- **CF-10 (E8, F05←F03)**: compras pela API ocupam vaga (pending), viram `confirmed`/`declined` pelo gateway de F03, e a recusa devolve a vaga em `availableSeats` (R05, R06, R08).
- **CF-11 (E8, F05←F03)**: rajada de 30 compras simultâneas na API em evento de lotação 5 → 5×202 e 25×409 (R07).
- **CF-12 (E9, F06←F01)**: visitante e participante não acessam check-in, cancelamento nem painel; organizador B não opera evento de A (R13).
- **CF-13 (E10, F06←F02)**: check-in, cancelar e painel aparecem na página de gestão de F02 do evento; depois de cancelado, a edição de F02 é recusada (R04, R11).
- **CF-14 (E11, F06←F03)**: ingresso comprado pela API (F03/F05) e pela vitrine passa no check-in com as mensagens de R10; código de outro evento → "Ingresso inválido para este evento" (R10).
- **CF-15 (E11, F06←F03)**: cancelar evento com um confirmado e um pendente lento (0003) → `refunded` e `cancelled` em até 10 s, e o pendente continua `cancelled` depois da resposta do gateway (R11).
- **CF-16 (E11, F06←F03)**: o painel conta vendas da vitrine e da API; receita usa o preço gravado em cada compra (R100 + R150 + R100 = R$ 350,00 no fluxo) (R03, R12).

## 8. Rastreabilidade das regras

| Regra | Critérios |
|------|-----------|
| R01 | F02-AC1, F02-AC2 |
| R02 | F02-AC3, F03-AC7, F04-AC1, F05-AC2, CF-05, CF-09 |
| R03 | F02-AC5, F02-AC6, F06-AC4, CF-03, CF-16 |
| R04 | F02-AC4, CF-13 |
| R05 | F02-AC5, F03-AC2, F05-AC2, CF-03, CF-07, CF-10 |
| R06 | F03-AC1, F05-AC3, CF-06, CF-10 |
| R07 | F03-AC6, F04-AC4, F05-AC3, F05-AC5, CF-07, CF-11 |
| R08 | F03-AC3, F03-AC4, CF-06, CF-07, CF-10 |
| R09 | F03-AC1, F04-AC3, F05-AC4, CF-02, CF-04, CF-06 |
| R10 | F06-AC1, CF-14 |
| R11 | F02-AC8, F03-AC8, F06-AC2, F06-AC3, CF-13, CF-15 |
| R12 | F06-AC4, CF-16 |
| R13 | F01-AC7, F02-AC7, F06-AC5, CF-01, CF-12 |

## 9. Fora de escopo

- Deploy e qualquer ambiente além do local.
- Gateway de pagamento real, e-mail e notificações.
- App mobile e qualidade visual.
- Cadastro de organizador pelo produto.
- Mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência pelo participante.
- Atualização em tempo real (recarregar basta).
- Suporte a múltiplos fusos: o produto usa `America/Sao_Paulo` (`-03:00`).
- Recuperação de senha, edição de perfil, paginação.
