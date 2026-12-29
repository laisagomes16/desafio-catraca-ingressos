import { withTx, type Queryable } from '../../db.ts';
import { EMAIL_RE, newId, newTicketCode, type TicketStatus } from '../../lib.ts';
import { occupiedSeats } from '../../occupancy.ts';
import { simulateGateway } from './gateway.ts';

/** F03 — motor de vendas (R05, R06, R07, R09, R11). Sem rotas HTTP: usado por F04, F05 e F06. */

export type PurchaseErrorCode = 'invalid_request' | 'event_not_available' | 'sold_out';

const DEFAULT_MESSAGES: Record<PurchaseErrorCode, string> = {
  invalid_request: 'Dados da compra inválidos',
  event_not_available: 'Evento não disponível para venda',
  sold_out: 'Ingressos esgotados',
};

export class PurchaseError extends Error {
  code: PurchaseErrorCode;
  constructor(code: PurchaseErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = 'PurchaseError';
    this.code = code;
  }
}

export interface Ticket {
  id: string;
  eventId: string;
  userId: string | null;
  buyerEmail: string;
  code: string;
  status: TicketStatus;
  priceCents: number;
  channel: 'web' | 'partner';
  checkedIn: boolean;
  checkedInAt: Date | null;
  createdAt: Date;
}

export interface TicketWithEvent extends Ticket {
  eventName: string;
  eventStartsAt: Date;
}

const TICKET_COLUMNS = `t.id, t.event_id, t.user_id, t.buyer_email, t.code, t.status, t.price_cents, t.channel,
  t.checked_in_at, t.created_at`;

export function mapTicket(row: any): Ticket {
  return {
    id: row.id,
    eventId: row.event_id,
    userId: row.user_id ?? null,
    buyerEmail: row.buyer_email,
    code: row.code,
    status: row.status,
    priceCents: Number(row.price_cents),
    channel: row.channel,
    checkedIn: row.checked_in_at != null,
    checkedInAt: row.checked_in_at ?? null,
    createdAt: row.created_at,
  };
}

/** Cartão válido: string com exatamente 16 dígitos. */
export function isValidCardNumber(v: unknown): v is string {
  return typeof v === 'string' && /^\d{16}$/.test(v);
}

const MAX_CODE_ATTEMPTS = 5;

/**
 * Compra de 1 ingresso (R06/R07). Valida antes de tocar no banco; depois trava a linha do evento
 * (FOR UPDATE), conta ocupadas e insere no mesmo lock. Retorna o ingresso `pending` sem esperar o gateway.
 */
export async function purchaseTicket(input: {
  eventId: string;
  buyerEmail: string;
  cardNumber: string;
  channel: 'web' | 'partner';
  userId?: string | null;
}): Promise<Ticket> {
  const buyerEmail = typeof input?.buyerEmail === 'string' ? input.buyerEmail.trim() : input?.buyerEmail;
  if (typeof buyerEmail !== 'string' || !EMAIL_RE.test(buyerEmail)) {
    throw new PurchaseError('invalid_request', 'E-mail do comprador inválido');
  }
  if (!isValidCardNumber(input.cardNumber)) {
    throw new PurchaseError('invalid_request', 'Número do cartão deve ter 16 dígitos');
  }
  if (input.channel !== 'web' && input.channel !== 'partner') {
    throw new PurchaseError('invalid_request', 'Canal de venda inválido');
  }
  const cardNumber = input.cardNumber;
  const eventId = typeof input.eventId === 'string' ? input.eventId : '';

  return withTx(async (tx) => {
    const ev = await tx.query<{ id: string; status: string; capacity: number; price_cents: number }>(
      `SELECT id, status, capacity, price_cents FROM events WHERE id = $1 FOR UPDATE`,
      [eventId],
    );
    const event = ev.rows[0];
    if (!event || event.status !== 'published') throw new PurchaseError('event_not_available');
    if ((await occupiedSeats(tx, event.id)) >= event.capacity) throw new PurchaseError('sold_out');

    const gw = simulateGateway(cardNumber);
    const id = newId('tkt');
    for (let attempt = 1; ; attempt++) {
      await tx.query('SAVEPOINT ticket_code');
      try {
        const r = await tx.query(
          `INSERT INTO tickets AS t (id, event_id, user_id, buyer_email, code, status, price_cents, channel,
             card_last4, gateway_outcome, gateway_respond_at)
           VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, clock_timestamp() + ($10::int * interval '1 millisecond'))
           RETURNING ${TICKET_COLUMNS}`,
          [id, event.id, input.userId ?? null, buyerEmail, newTicketCode(), event.price_cents, input.channel,
            cardNumber.slice(-4), gw.outcome, gw.delayMs],
        );
        await tx.query('RELEASE SAVEPOINT ticket_code');
        return mapTicket(r.rows[0]);
      } catch (err: any) {
        await tx.query('ROLLBACK TO SAVEPOINT ticket_code');
        const codeCollision = err?.code === '23505' && String(err?.constraint ?? '').includes('code');
        if (!codeCollision || attempt >= MAX_CODE_ATTEMPTS) throw err;
      }
    }
  });
}

export async function getTicket(db: Queryable, id: string): Promise<Ticket | null> {
  const r = await db.query(`SELECT ${TICKET_COLUMNS} FROM tickets t WHERE t.id = $1`, [String(id ?? '')]);
  return r.rows[0] ? mapTicket(r.rows[0]) : null;
}

/** Busca pelo código do ingresso; o código é normalizado para maiúsculas (e sem espaços nas pontas). */
export async function getTicketByCode(db: Queryable, code: string): Promise<Ticket | null> {
  const normalized = String(code ?? '').trim().toUpperCase();
  if (!normalized) return null;
  const r = await db.query(`SELECT ${TICKET_COLUMNS} FROM tickets t WHERE t.code = $1`, [normalized]);
  return r.rows[0] ? mapTicket(r.rows[0]) : null;
}

/** Ingressos do usuário com nome e data do evento, mais recentes primeiro. */
export async function listTicketsByUser(db: Queryable, userId: string): Promise<TicketWithEvent[]> {
  const r = await db.query(
    `SELECT ${TICKET_COLUMNS}, e.name AS event_name, e.starts_at AS event_starts_at
       FROM tickets t JOIN events e ON e.id = t.event_id
      WHERE t.user_id = $1
      ORDER BY t.created_at DESC, t.id DESC`,
    [userId],
  );
  return r.rows.map((row) => ({ ...mapTicket(row), eventName: row.event_name, eventStartsAt: row.event_starts_at }));
}

/** R05: lotação − (pendentes + confirmados), nunca negativo; 0 se o evento não existe ou está cancelado. */
export async function availableSeats(db: Queryable, eventId: string): Promise<number> {
  const r = await db.query<{ capacity: number; status: string }>(
    `SELECT capacity, status FROM events WHERE id = $1`, [String(eventId ?? '')]);
  const ev = r.rows[0];
  if (!ev || ev.status === 'cancelled') return 0;
  return Math.max(0, ev.capacity - (await occupiedSeats(db, eventId)));
}

/**
 * R11: chamado por F06 dentro da transação que cancela o evento (com a linha do evento travada).
 * confirmed → refunded, pending → cancelled. Ingressos declined não mudam.
 */
export async function cancelEventTickets(tx: Queryable, eventId: string): Promise<{ refunded: number; cancelled: number }> {
  const refunded = await tx.query(
    `UPDATE tickets SET status = 'refunded', resolved_at = clock_timestamp() WHERE event_id = $1 AND status = 'confirmed'`,
    [eventId]);
  const cancelled = await tx.query(
    `UPDATE tickets SET status = 'cancelled', resolved_at = clock_timestamp() WHERE event_id = $1 AND status = 'pending'`,
    [eventId]);
  return { refunded: refunded.rowCount ?? 0, cancelled: cancelled.rowCount ?? 0 };
}
