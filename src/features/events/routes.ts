import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool, withTx, type Queryable } from '../../db.ts';
import { html, sendPage } from '../../html.ts';
import { EVENT_STATUS_LABEL, formatDisplayDate, newId } from '../../lib.ts';
import { occupiedSeats } from '../../occupancy.ts';
import type { SessionUser } from '../../auth.ts';
import {
  MSG_CANCELLED, MSG_NOT_DRAFT, eventFormFields, msgCapacityBelowOccupied, parseEventForm, rawEventForm,
  renderManagementPage, sendNotFound, type EventFormRaw,
} from './management.ts';
import { getOwnedEvent, listOrganizerEvents, mapEvent, type EventRecord } from './repo.ts';

const EMPTY_FORM: EventFormRaw = { name: '', startsAt: '', venue: '', capacity: '', price: '' };

/** A guarda global de F01 já garante organizador em /org; isto só obtém o usuário tipado. */
function organizer(req: FastifyRequest): SessionUser {
  return req.user as SessionUser;
}

function newEventPage(req: FastifyRequest, reply: FastifyReply, values: EventFormRaw, error?: string, status = 200) {
  return sendPage(reply, 'Novo evento', req.user, html`
    <p><a href="/org">← Meus eventos</a></p>
    <h1>Novo evento</h1>
    ${error ? html`<p class="error">${error}</p>` : ''}
    <form method="post" action="/org/events">
      ${eventFormFields(values)}
      <button type="submit">Criar evento</button>
    </form>`, status);
}

type LockedResult =
  | { kind: 'not_found' }
  | { kind: 'error'; event: EventRecord; error: string }
  | { kind: 'ok'; event: EventRecord };

/** Trava a linha do evento (mesmo lock da compra em F03) e só a devolve se for do organizador (R13). */
async function lockOwnedEvent(tx: Queryable, organizerId: string, id: string): Promise<EventRecord | null> {
  const r = await tx.query(`SELECT * FROM events WHERE id = $1 FOR UPDATE`, [id]);
  const row = r.rows[0];
  if (!row || row.organizer_id !== organizerId) return null;
  return mapEvent(row);
}

export async function eventsPlugin(app: FastifyInstance) {
  app.get('/org', async (req, reply) => {
    const user = organizer(req);
    const events = await listOrganizerEvents(pool, user.id);
    return sendPage(reply, 'Meus eventos', user, html`
      <h1>Meus eventos</h1>
      <p><a href="/org/events/new">Novo evento</a></p>
      ${events.length === 0 ? html`<p>Você ainda não criou eventos.</p>` : html`
      <table>
        <thead><tr><th>Evento</th><th>Data</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${events.map((e) => html`<tr>
            <td>${e.name}</td>
            <td>${formatDisplayDate(e.startsAt)}</td>
            <td>${EVENT_STATUS_LABEL[e.status]}</td>
            <td><a href="/org/events/${e.id}">Gerenciar</a></td>
          </tr>`)}
        </tbody>
      </table>`}`);
  });

  app.get('/org/events/new', async (req, reply) => newEventPage(req, reply, EMPTY_FORM));

  app.post('/org/events', async (req, reply) => {
    const user = organizer(req);
    const parsed = parseEventForm(req.body);
    if (!parsed.ok) return newEventPage(req, reply, rawEventForm(req.body), parsed.error, 422);
    const v = parsed.values;
    const id = newId('evt');
    await pool.query(
      `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')`,
      [id, user.id, v.name, v.startsAt, v.venue, v.capacity, v.priceCents]);
    return reply.redirect(`/org/events/${id}`, 303);
  });

  app.get('/org/events/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const event = await getOwnedEvent(pool, organizer(req).id, id);
    if (!event) return sendNotFound(req, reply);
    return renderManagementPage(req, reply, event);
  });

  // Edição (R01, R03, R11): tudo sob o lock da linha do evento.
  app.post('/org/events/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const user = organizer(req);
    const result = await withTx<LockedResult>(async (tx) => {
      const event = await lockOwnedEvent(tx, user.id, id);
      if (!event) return { kind: 'not_found' };
      if (event.status === 'cancelled') return { kind: 'error', event, error: MSG_CANCELLED };
      const parsed = parseEventForm(req.body);
      if (!parsed.ok) return { kind: 'error', event, error: parsed.error };
      const v = parsed.values;
      const occupied = await occupiedSeats(tx, id);
      if (v.capacity < occupied) return { kind: 'error', event, error: msgCapacityBelowOccupied(occupied) };
      // Preço novo só vale para compras futuras: ingressos guardam o próprio price_cents (R03).
      const r = await tx.query(
        `UPDATE events SET name = $2, starts_at = $3, venue = $4, capacity = $5, price_cents = $6, updated_at = now()
         WHERE id = $1 RETURNING *`,
        [id, v.name, v.startsAt, v.venue, v.capacity, v.priceCents]);
      return { kind: 'ok', event: mapEvent(r.rows[0]) };
    });
    if (result.kind === 'not_found') return sendNotFound(req, reply);
    if (result.kind === 'error') return renderManagementPage(req, reply, result.event, { error: result.error, status: 422 });
    return reply.redirect(`/org/events/${id}`, 303);
  });

  // Publicação (R02): só rascunho → publicado.
  app.post('/org/events/:id/publish', async (req, reply) => {
    const { id } = req.params as { id: string };
    const user = organizer(req);
    const result = await withTx<LockedResult>(async (tx) => {
      const event = await lockOwnedEvent(tx, user.id, id);
      if (!event) return { kind: 'not_found' };
      if (event.status === 'cancelled') return { kind: 'error', event, error: MSG_CANCELLED };
      if (event.status !== 'draft') return { kind: 'error', event, error: MSG_NOT_DRAFT };
      const r = await tx.query(
        `UPDATE events SET status = 'published', published_at = now(), updated_at = now() WHERE id = $1 RETURNING *`, [id]);
      return { kind: 'ok', event: mapEvent(r.rows[0]) };
    });
    if (result.kind === 'not_found') return sendNotFound(req, reply);
    if (result.kind === 'error') return renderManagementPage(req, reply, result.event, { error: result.error, status: 422 });
    return reply.redirect(`/org/events/${id}`, 303);
  });
}
