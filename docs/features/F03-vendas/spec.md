# F03 — Motor de vendas e gateway simulado (spec)

PRD: §3 F03. Wave 2 (paralela a F02). Consome de F01: schema (`events`, `tickets`), `withTx`, `newId`, `newTicketCode`, `occupiedSeats`, `EMAIL_RE`, config.
Regras: R05, R06, R07, R08, R09, R11 (parte de ingressos). F03 **não tem rotas HTTP**: é um serviço usado por F04 (vitrine), F05 (API) e F06 (operação).

## Arquivos
- `src/features/sales/gateway.ts` — gateway simulado (função pura + escala de atraso).
- `src/features/sales/service.ts` — compra, consulta de ingressos, disponibilidade, cancelamento de ingressos.
- `src/features/sales/worker.ts` — worker que entrega as respostas do gateway (substitui o stub; mantém a assinatura `startGatewayWorker()`).
- `test/f03-sales.test.ts`. Não editar `src/features/events/*` (F02, paralela). F03 lê a tabela `events` diretamente por SQL.

## Interface pública
```ts
// gateway.ts
export type GatewayOutcome = 'approved' | 'declined';
export function simulateGateway(cardNumber: string, opts?: { scale?: number; random?: () => number }):
  { outcome: GatewayOutcome; delayMs: number };
//   final 0001 → approved, 2000–5000 ms | 0002 → declined, 2000–5000 | 0003 → approved, 30000–40000
//   0004 → declined, 30000–40000 | outro → declined, 2000–5000. delayMs = base × scale (scale padrão = config.gatewayDelayScale).

// service.ts
export type PurchaseErrorCode = 'invalid_request' | 'event_not_available' | 'sold_out';
export class PurchaseError extends Error { code: PurchaseErrorCode }   // campo declarado, atribuído no construtor
export interface Ticket {
  id: string; eventId: string; userId: string | null; buyerEmail: string; code: string;
  status: TicketStatus; priceCents: number; channel: 'web' | 'partner';
  checkedIn: boolean; checkedInAt: Date | null; createdAt: Date;
}
export interface TicketWithEvent extends Ticket { eventName: string; eventStartsAt: Date }
export function isValidCardNumber(v: unknown): v is string;          // string com exatamente 16 dígitos
export async function purchaseTicket(input: { eventId: string; buyerEmail: string; cardNumber: string;
  channel: 'web' | 'partner'; userId?: string | null }): Promise<Ticket>;  // lança PurchaseError
export async function getTicket(db: Queryable, id: string): Promise<Ticket | null>;
export async function getTicketByCode(db: Queryable, code: string): Promise<Ticket | null>;  // código normalizado p/ maiúsculas
export async function listTicketsByUser(db: Queryable, userId: string): Promise<TicketWithEvent[]>; // mais recentes primeiro
export async function availableSeats(db: Queryable, eventId: string): Promise<number>;  // R05; 0 se cancelado/inexistente
export async function cancelEventTickets(tx: Queryable, eventId: string): Promise<{ refunded: number; cancelled: number }>;
export function mapTicket(row: any): Ticket;

// worker.ts
export async function processDueGatewayResponses(): Promise<number>;  // aplica respostas vencidas; retorna quantas
export function startGatewayWorker(intervalMs?: number): { stop: () => void };
```

## Compra (R06, R07) — algoritmo
1. Validação **antes** de tocar no banco, nesta ordem: `buyerEmail` string que casa `EMAIL_RE`; `cardNumber` com `isValidCardNumber`.
   Falha → `PurchaseError('invalid_request')`. Nenhum ingresso é criado.
   (Detalhes da implementação: o e-mail é comparado sem espaços nas pontas; `channel` fora de `web`/`partner` também é `invalid_request`.
   `new PurchaseError(code, message?)`: sem mensagem, usa o texto padrão do código — `sold_out` → `Ingressos esgotados`.)
2. `withTx`: `SELECT id, status, capacity, price_cents FROM events WHERE id = $1 FOR UPDATE`.
   - inexistente ou `status <> 'published'` → `event_not_available`.
   - `occupiedSeats(tx, id) >= capacity` → `sold_out`.
3. `simulateGateway(card)` → grava o ingresso `pending` com `price_cents` = preço vigente (R03), `code = newTicketCode()`,
   `card_last4`, `gateway_outcome`, `gateway_respond_at = clock_timestamp() + delayMs`. Colisão de `code` (UNIQUE) → novo código (até 5 tentativas, com SAVEPOINT).
4. Commit e retorno imediato — a compra **não espera** o gateway.

**Por que vale sob concorrência (R07)**: o `FOR UPDATE` na linha do evento serializa todas as transações que compram, cancelam
ou mudam a lotação daquele evento; a contagem de ocupadas e o INSERT acontecem dentro do mesmo lock, então duas compras não
podem ver a mesma última vaga. Compras de eventos diferentes não se bloqueiam. Prova: teste com 30 compras simultâneas
(`Promise.all`) em lotação 5, repetido em 5 eventos novos → exatamente 5 sucessos e 25 `sold_out` em cada, e ocupadas = 5.

## Gateway assíncrono (R08, R11)
- A resposta é modelada como "chega em `gateway_respond_at`". O worker (intervalo `config.workerIntervalMs`, padrão 250 ms) roda:
  `UPDATE tickets SET status = CASE gateway_outcome WHEN 'approved' THEN 'confirmed' ELSE 'declined' END, resolved_at = clock_timestamp()
   WHERE status = 'pending' AND gateway_respond_at <= clock_timestamp()`.
- Recusado sai de ocupadas automaticamente (só `pending`/`confirmed` contam) → vaga liberada (R08).
- O `WHERE status = 'pending'` garante R11: ingresso já `cancelled` pelo cancelamento do evento nunca é alterado por resposta tardia.
- Estado persistido no banco: reiniciar o app não perde respostas pendentes.
- Erros do worker são logados e não derrubam o processo; execuções não se sobrepõem.

## Cancelamento de ingressos (R11)
`cancelEventTickets(tx, eventId)` (chamado por F06 dentro da transação que cancela o evento, já com o lock):
`confirmed → refunded`, `pending → cancelled`, ambos com `resolved_at`. Ingressos `declined` não mudam.

## Disponibilidade (R05)
`availableSeats` = `0` se evento inexistente ou `cancelled`; senão `max(0, capacity − occupiedSeats)`. Rascunho calcula normalmente
(quem filtra visibilidade é F04/F05).
