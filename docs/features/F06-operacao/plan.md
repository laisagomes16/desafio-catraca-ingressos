# F06 — Plano

1. `dashboard.ts`: `getDashboard(db, event)` com a consulta agregada + `availableSeats`.
2. Registrar as três seções na página de gestão de F02.
3. `POST /org/events/:id/checkin` com a precedência de R10 em transação.
4. `POST /org/events/:id/cancel` transacional com `cancelEventTickets`.
5. Testes `test/f06-operations.test.ts`: as 5 mensagens, cancelamento (estorno/cancelado, resposta tardia ignorada, edição bloqueada),
   painel com receita em preços diferentes e vendas web+API, isolamento entre organizadores.
6. Gates verdes; PR `feat/f06-operacao`.
