# F03 — Plano

1. `gateway.ts`: `simulateGateway` com tabela de finais e faixas de atraso; `random` injetável para teste determinístico.
2. `service.ts`: `mapTicket`, `isValidCardNumber`, `PurchaseError`, consultas `getTicket`, `getTicketByCode`, `listTicketsByUser`, `availableSeats`.
3. `purchaseTicket` transacional com `FOR UPDATE`, contagem por `occupiedSeats`, retry de código único com SAVEPOINT.
4. `cancelEventTickets`.
5. `worker.ts`: `processDueGatewayResponses` + `startGatewayWorker` sem sobreposição.
6. Testes `test/f03-sales.test.ts`: tabela do gateway (faixas e escala), validação, ordem dos erros, pendente ocupa vaga, aprovação/recusa,
   rajada de 30 concorrentes × 5 eventos, cancelamento + resposta tardia ignorada. Eventos de teste inseridos via SQL (F02 é paralela).
7. Gates verdes; PR `feat/f03-vendas`.
