import type { FastifyInstance, FastifyRequest } from 'fastify';
import { pool, withTx } from '../../db.ts';
import { html } from '../../html.ts';
import { formatBRL, formatDisplayDate } from '../../lib.ts';
import type { SessionUser } from '../../auth.ts';
import { registerManagementSection, renderManagementPage, sendNotFound } from '../events/management.ts';
import { getOwnedEvent, mapEvent, type EventRecord } from '../events/repo.ts';
import { cancelEventTickets } from '../sales/service.ts';
import { getDashboard } from './dashboard.ts';

/** F06 — check-in (R10), cancelamento (R11) e painel (R12) na página de gestão de F02. */

// ---------- Mensagens (texto exato do brief / spec) ----------
export const MSG_INVALID = 'Ingresso inválido para este evento';
export const MSG_EVENT_CANCELLED = 'Evento cancelado';
export const MSG_NOT_CONFIRMED = 'Ingresso não confirmado';
export const MSG_ALREADY_USED = 'Ingresso já utilizado';
export const MSG_ENTRY_OK = 'Entrada liberada';
export const MSG_ONLY_PUBLISHED = 'Só eventos publicados podem ser cancelados';

function organizer(req: FastifyRequest): SessionUser {
  return req.user as SessionUser;
}

// ---------- Seções da página de gestão (ordem: painel, check-in, cancelar) ----------
async function dashboardSection(event: EventRecord) {
  const d = await getDashboard(pool, event.id);
  const row = (label: string, metric: string, value: string | number) =>
    html`<tr><th>${label}</th><td data-metric="${metric}">${value}</td></tr>`;
  return html`
    <section id="painel">
      <h2>Painel</h2>
      <table>
        <tbody>
          ${row('Confirmados', 'confirmed', d.confirmed)}
          ${row('Pendentes', 'pending', d.pending)}
          ${row('Check-ins', 'checkins', d.checkins)}
          ${row('Vagas disponíveis', 'available', d.available)}
          ${row('Receita', 'revenue', formatBRL(d.revenueCents))}
          ${row('Estornados', 'refunded', d.refunded)}
        </tbody>
      </table>
    </section>`;
}

async function checkinSection(event: EventRecord) {
  return html`
    <section id="checkin">
      <h2>Check-in</h2>
      <form method="post" action="/org/events/${event.id}/checkin">
        <label>Código do ingresso <input type="text" name="code" autocomplete="off" required autofocus></label>
        <button type="submit">Validar entrada</button>
      </form>
    </section>`;
}

async function cancelSection(event: EventRecord) {
  if (event.status === 'published') {
    return html`
    <section id="cancelar">
      <h2>Cancelar evento</h2>
      <form method="post" action="/org/events/${event.id}/cancel">
        <button type="submit">Cancelar evento — irreversível</button>
      </form>
    </section>`;
  }
  if (event.status === 'cancelled') {
    return html`
    <section id="cancelar">
      <h2>Cancelar evento</h2>
      <p>Evento cancelado em ${event.cancelledAt ? formatDisplayDate(event.cancelledAt) : ''}</p>
    </section>`;
  }
  return html`
    <section id="cancelar">
      <h2>Cancelar evento</h2>
      <p>Só eventos publicados podem ser cancelados.</p>
    </section>`;
}

// O registro de seções é global (módulo de F02); o plugin pode ser registrado em vários apps (testes).
let sectionsRegistered = false;
function registerSections() {
  if (sectionsRegistered) return;
  sectionsRegistered = true;
  registerManagementSection(dashboardSection);
  registerManagementSection(checkinSection);
  registerManagementSection(cancelSection);
}

/** R10: a primeira condição verdadeira define a mensagem. Tudo sob lock do evento e do ingresso. */
async function checkIn(eventId: string, rawCode: string): Promise<{ event: EventRecord; message: string }> {
  const code = rawCode.trim().toUpperCase();
  return withTx(async (tx) => {
    const ev = await tx.query(`SELECT * FROM events WHERE id = $1 FOR UPDATE`, [eventId]);
    const event = mapEvent(ev.rows[0]);
    const t = code
      ? await tx.query<{ id: string; event_id: string; status: string; checked_in_at: Date | null }>(
        `SELECT id, event_id, status, checked_in_at FROM tickets WHERE code = $1 FOR UPDATE`, [code])
      : { rows: [] };
    const ticket = t.rows[0];
    if (!ticket || ticket.event_id !== event.id) return { event, message: MSG_INVALID };
    if (event.status === 'cancelled') return { event, message: MSG_EVENT_CANCELLED };
    if (ticket.status !== 'confirmed') return { event, message: MSG_NOT_CONFIRMED };
    if (ticket.checked_in_at != null) return { event, message: MSG_ALREADY_USED };
    await tx.query(`UPDATE tickets SET checked_in_at = clock_timestamp() WHERE id = $1`, [ticket.id]);
    return { event, message: MSG_ENTRY_OK };
  });
}

export async function operationsPlugin(app: FastifyInstance) {
  registerSections();

  app.post('/org/events/:id/checkin', async (req, reply) => {
    const { id } = req.params as { id: string };
    const owned = await getOwnedEvent(pool, organizer(req).id, id);
    if (!owned) return sendNotFound(req, reply); // R13
    const b = (req.body ?? {}) as Record<string, unknown>;
    const { event, message } = await checkIn(owned.id, typeof b.code === 'string' ? b.code : '');
    return renderManagementPage(req, reply, event, { flash: message });
  });

  // R11: só publicado; irreversível; ingressos transicionam na mesma transação, sob o lock do evento.
  app.post('/org/events/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    const user = organizer(req);
    const result = await withTx(async (tx) => {
      const r = await tx.query(`SELECT * FROM events WHERE id = $1 FOR UPDATE`, [id]);
      const row = r.rows[0];
      if (!row || row.organizer_id !== user.id) return { kind: 'not_found' as const };
      const event = mapEvent(row);
      if (event.status !== 'published') return { kind: 'error' as const, event };
      await tx.query(
        `UPDATE events SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = $1`, [id]);
      await cancelEventTickets(tx, id);
      return { kind: 'ok' as const };
    });
    if (result.kind === 'not_found') return sendNotFound(req, reply);
    if (result.kind === 'error') {
      return renderManagementPage(req, reply, result.event, { error: MSG_ONLY_PUBLISHED, status: 422 });
    }
    return reply.redirect(`/org/events/${id}`, 303);
  });
}
