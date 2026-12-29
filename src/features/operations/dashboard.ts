import type { Queryable } from '../../db.ts';
import { availableSeats } from '../sales/service.ts';

/** F06 — números do painel do evento (R12). Conta vitrine e API, pois lê todos os ingressos do evento. */
export interface Dashboard {
  confirmed: number;
  pending: number;
  checkins: number;
  available: number;
  revenueCents: number;
  refunded: number;
}

export async function getDashboard(db: Queryable, eventId: string): Promise<Dashboard> {
  const r = await db.query<{ confirmed: number; pending: number; checkins: number; revenue_cents: string; refunded: number }>(
    `SELECT count(*) FILTER (WHERE status = 'confirmed')::int                              AS confirmed,
            count(*) FILTER (WHERE status = 'pending')::int                                AS pending,
            count(*) FILTER (WHERE status = 'confirmed' AND checked_in_at IS NOT NULL)::int AS checkins,
            coalesce(sum(price_cents) FILTER (WHERE status = 'confirmed'), 0)::bigint       AS revenue_cents,
            count(*) FILTER (WHERE status = 'refunded')::int                               AS refunded
       FROM tickets WHERE event_id = $1`,
    [eventId],
  );
  const row = r.rows[0]!;
  return {
    confirmed: row.confirmed,
    pending: row.pending,
    checkins: row.checkins,
    // Receita: soma do price_cents gravado em cada ingresso confirmado — preço vigente na compra (R03).
    revenueCents: Number(row.revenue_cents),
    refunded: row.refunded,
    available: await availableSeats(db, eventId), // R05; 0 se cancelado
  };
}
