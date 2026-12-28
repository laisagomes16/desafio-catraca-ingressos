# F04 — Plano

1. `GET /` com `listPublishedEvents` + `availableSeats` por evento.
2. `GET /events/:id` com as variações por papel e "Ingressos esgotados".
3. `POST /events/:id/purchase` mapeando `PurchaseError` para páginas/códigos HTTP.
4. `GET /me/tickets` com rótulos de status e código.
5. Testes `test/f04-storefront.test.ts` (eventos criados via rotas de F02, worker de F03 com `processDueGatewayResponses`).
6. Gates verdes; PR `feat/f04-vitrine`.
