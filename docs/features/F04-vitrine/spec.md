# F04 — Vitrine e compra do participante (spec)

PRD: §3 F04. Wave 3 (paralela a F05 e F06). Regras: R02, R05, R06, R07, R08, R09.
Consome: F01 (`requireRole`, `sendPage`, `html`, `formatBRL`, `formatDisplayDate`, `TICKET_STATUS_LABEL`), F02 (`listPublishedEvents`, `getEvent`),
F03 (`purchaseTicket`, `PurchaseError`, `availableSeats`, `listTicketsByUser`).

## Arquivos
- `src/features/storefront/routes.ts` (substitui o stub de F01), `test/f04-storefront.test.ts`. Não editar arquivos de F05/F06.

## Rotas
| Método | Rota | Comportamento |
|--------|------|---------------|
| GET | `/` | Vitrine: eventos de `listPublishedEvents` (publicados e não cancelados): nome (link para `/events/:id`), data, local, preço, vagas disponíveis. Sem eventos: "Nenhum evento à venda". Visível a todos. |
| GET | `/events/:id` | Detalhe. Evento inexistente, rascunho ou cancelado → 404 "Evento não encontrado". Se `availableSeats = 0` → exibe **`Ingressos esgotados`** no lugar do formulário. Senão: participante logado vê formulário `cardNumber` + botão Comprar; visitante vê link "Entre para comprar" (`/login?next=/events/:id`); organizador vê aviso "Compras são feitas por contas de participante". |
| POST | `/events/:id/purchase` | Exige participante (visitante → 302 login; organizador → 403). Remove espaços do cartão e chama `purchaseTicket({channel:'web', userId, buyerEmail: user.email})`. Sucesso → 303 `/me/tickets`. `sold_out` → 409 com a página do evento exibindo **`Ingressos esgotados`**. `invalid_request` → 422 com "Número de cartão inválido: informe 16 dígitos". `event_not_available` → 404. |
| GET | `/me/tickets` | Exige login de participante (visitante → login; organizador → 403). Tabela "Meus ingressos": Evento, Data, Status (rótulo em português: pendente/confirmado/recusado/cancelado/estornado), Código; e "check-in realizado" quando houver. Vazio: "Você ainda não tem ingressos". |

Cada linha de ingresso tem `data-ticket-code="<code>"` e a célula de status `data-status="<valor api>"` para facilitar verificação por script.
O status é lido do banco a cada requisição — recarregar a página mostra o novo status (sem tempo real, fora de escopo).

## Detalhes de implementação (decididos na implementação)
- Na vitrine, a coluna de vagas mostra `Ingressos esgotados` quando `availableSeats = 0` (o link para o evento continua).
- `POST /events/:id/purchase` de visitante → 302 para `/login?next=/events/:id` (volta à página do evento, não à URL do POST).
- Em "Meus ingressos", "check-in realizado" fica numa coluna própria (Check-in), para a célula `data-status` conter só o rótulo do status.
- O 409 de esgotado e o 422 de cartão inválido re-renderizam a página do evento (com a mensagem); nenhum arquivo compartilhado foi alterado.
