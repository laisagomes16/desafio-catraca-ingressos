import type { Queryable } from './db.ts';

/** R05: vagas ocupadas = ingressos pendentes + confirmados. Consulta canônica usada por F02 e F03. */
export async function occupiedSeats(db: Queryable, eventId: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
  return r.rows[0]?.n ?? 0;
}
