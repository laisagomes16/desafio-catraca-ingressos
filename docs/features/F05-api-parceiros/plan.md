# F05 — Plano

1. Plugin com prefixo, hook de chave e `setErrorHandler` → 422.
2. `GET /events`, `POST /events/:id/purchases`, `GET /tickets/:id` mapeando `PurchaseError`.
3. Testes `test/f05-partner.test.ts`: 401 nas três rotas (sem e com chave errada), formatos exatos, ordem dos erros, rascunho fora da lista,
   ingresso da vitrine consultável, rajada 30×lotação 5 em duas rodadas, recusa devolve `availableSeats`.
4. Gates verdes; PR `feat/f05-api-parceiros`.
