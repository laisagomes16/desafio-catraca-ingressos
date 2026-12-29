import type { Queryable } from '../../db.ts';
import type { EventStatus } from '../../lib.ts';

/** F02 — acesso a dados de eventos. Interface pública consumida por F04, F05 e F06. */
export interface EventRecord {
  id: string;
  organizerId: string;
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
  status: EventStatus;
  createdAt: Date;
  publishedAt: Date | null;
  cancelledAt: Date | null;
}

const COLUMNS = `id, organizer_id, name, starts_at, venue, capacity, price_cents, status,
  created_at, published_at, cancelled_at`;

function toDate(v: unknown): Date {
  return v instanceof Date ? v : new Date(String(v));
}

/** Converte uma linha snake_case da tabela `events` em EventRecord. */
export function mapEvent(row: any): EventRecord {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    name: row.name,
    startsAt: toDate(row.starts_at),
    venue: row.venue,
    capacity: Number(row.capacity),
    priceCents: Number(row.price_cents),
    status: row.status,
    createdAt: toDate(row.created_at),
    publishedAt: row.published_at == null ? null : toDate(row.published_at),
    cancelledAt: row.cancelled_at == null ? null : toDate(row.cancelled_at),
  };
}

export async function getEvent(db: Queryable, id: string): Promise<EventRecord | null> {
  const r = await db.query(`SELECT ${COLUMNS} FROM events WHERE id = $1`, [id]);
  return r.rows[0] ? mapEvent(r.rows[0]) : null;
}

/** Retorna o evento só se pertencer ao organizador; senão null (R13). */
export async function getOwnedEvent(db: Queryable, organizerId: string, id: string): Promise<EventRecord | null> {
  const r = await db.query(`SELECT ${COLUMNS} FROM events WHERE id = $1 AND organizer_id = $2`, [id, organizerId]);
  return r.rows[0] ? mapEvent(r.rows[0]) : null;
}

/** Eventos publicados (não inclui rascunhos nem cancelados), em ordem de início. */
export async function listPublishedEvents(db: Queryable): Promise<EventRecord[]> {
  const r = await db.query(`SELECT ${COLUMNS} FROM events WHERE status = 'published' ORDER BY starts_at, id`);
  return r.rows.map(mapEvent);
}

export async function listOrganizerEvents(db: Queryable, organizerId: string): Promise<EventRecord[]> {
  const r = await db.query(`SELECT ${COLUMNS} FROM events WHERE organizer_id = $1 ORDER BY starts_at, id`, [organizerId]);
  return r.rows.map(mapEvent);
}
