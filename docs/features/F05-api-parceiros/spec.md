# F05 — API de parceiros (spec)

PRD: §3 F05. Wave 3. Contrato **fixo** do brief. Regras: R02, R05, R06, R07, R09.
Consome: F01 (`config.partnerApiKey`, `formatApiDate`), F02 (`listPublishedEvents`), F03 (`purchaseTicket`, `PurchaseError`, `availableSeats`, `getTicket`).

## Arquivos
- `src/features/partner/routes.ts` (substitui o stub), `test/f05-partner.test.ts`.

## Decisões
- Plugin encapsulado com `prefix: '/api/partner'` registrado dentro de `partnerPlugin`.
- **Autenticação** em hook `onRequest` do escopo: `X-Api-Key` ausente ou diferente de `config.partnerApiKey` (comparação em tempo constante)
  → `401 {"error":"unauthorized"}`. Roda antes do parse do corpo, então vale para qualquer corpo.
- **Corpo inválido** (JSON malformado, sem `Content-Type` JSON, campo faltando, tipos errados, e-mail mal formado, cartão ≠ 16 dígitos)
  → `422 {"error":"invalid_request"}`. Erros de parse do Fastify são convertidos por `setErrorHandler` do escopo (nunca 400/415).
- Ordem dos erros da compra (após a chave): 422 → 404 `event_not_available` → 409 `sold_out` — a mesma ordem de `purchaseTicket`.
- Rota desconhecida dentro do prefixo também exige chave; com chave válida → `404 {"error":"not_found"}`. Erro inesperado → `500 {"error":"internal_error"}`.
- "Sem Content-Type JSON" inclui `application/x-www-form-urlencoded` (que o `@fastify/formbody` global parsearia): a rota checa o Content-Type e responde 422.
- Comparação da chave em tempo constante: `timingSafeEqual` sobre os SHA-256 da chave enviada e da configurada (não vaza o comprimento).

## Rotas e formatos (exatos)
- `GET /api/partner/events` → `200` array de `{ id, name, startsAt, priceCents, availableSeats }`; `startsAt` com `formatApiDate` (`…-03:00`);
  `availableSeats` de `availableSeats()` (R05). Só publicados e não cancelados (R02).
- `POST /api/partner/events/:eventId/purchases` corpo `{ buyerEmail, cardNumber }` → `202 { ticketId, code, status: "pending" }` (channel `partner`, `userId` nulo).
- `GET /api/partner/tickets/:ticketId` → `200 { ticketId, code, eventId, status, checkedIn }` para ingresso de qualquer canal; inexistente → `404 {"error":"ticket_not_found"}`.
- Respostas sempre `application/json; charset=utf-8`; nenhum campo extra.
