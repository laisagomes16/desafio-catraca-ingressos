import type { FastifyInstance, FastifyReply } from 'fastify';
import { requireRole, type SessionUser } from '../../auth.ts';
import { pool } from '../../db.ts';
import { html, sendPage } from '../../html.ts';
import { formatBRL, formatDisplayDate, TICKET_STATUS_LABEL } from '../../lib.ts';
import { getEvent, listPublishedEvents, type EventRecord } from '../events/repo.ts';
import { availableSeats, listTicketsByUser, purchaseTicket, PurchaseError } from '../sales/service.ts';

/** F04 — vitrine, página do evento com compra e "Meus ingressos" (R02, R05–R09). */

const SOLD_OUT = 'Ingressos esgotados';
const INVALID_CARD = 'Número de cartão inválido: informe 16 dígitos';

function notFound(reply: FastifyReply, user: SessionUser | null) {
  return sendPage(reply, 'Evento não encontrado', user,
    html`<h1>Evento não encontrado</h1><p><a href="/">Voltar à vitrine</a></p>`, 404);
}

/** Evento visível ao público: existe e está publicado (rascunho e cancelado ficam de fora — R02). */
async function getPublicEvent(id: string): Promise<EventRecord | null> {
  const ev = await getEvent(pool, String(id ?? ''));
  return ev && ev.status === 'published' ? ev : null;
}

function purchaseArea(ev: EventRecord, seats: number, user: SessionUser | null, error?: string) {
  if (seats <= 0) return html`<p class="message">${SOLD_OUT}</p>`;
  if (!user) {
    return html`<p><a href="/login?next=${encodeURIComponent(`/events/${ev.id}`)}">Entre para comprar</a></p>`;
  }
  if (user.role !== 'participant') return html`<p>Compras são feitas por contas de participante.</p>`;
  return html`
    ${error ? html`<p class="error">${error}</p>` : ''}
    <form method="post" action="/events/${ev.id}/purchase">
      <label>Número do cartão (16 dígitos)
        <input type="text" name="cardNumber" inputmode="numeric" autocomplete="cc-number" required>
      </label>
      <button type="submit">Comprar</button>
    </form>`;
}

async function sendEventPage(
  reply: FastifyReply, ev: EventRecord, user: SessionUser | null, opts: { status?: number; error?: string } = {},
) {
  const seats = await availableSeats(pool, ev.id);
  return sendPage(reply, ev.name, user, html`
    <h1>${ev.name}</h1>
    <p>Data: ${formatDisplayDate(ev.startsAt)}</p>
    <p>Local: ${ev.venue}</p>
    <p>Preço: ${formatBRL(ev.priceCents)}</p>
    <p>Vagas disponíveis: ${seats}</p>
    <section>${purchaseArea(ev, seats, user, opts.error)}</section>`, opts.status ?? 200);
}

export async function storefrontPlugin(app: FastifyInstance) {
  app.get('/', async (req, reply) => {
    const events = await listPublishedEvents(pool);
    if (events.length === 0) {
      return sendPage(reply, 'Vitrine', req.user, html`<h1>Vitrine</h1><p>Nenhum evento à venda</p>`);
    }
    const rows = [];
    for (const ev of events) {
      const seats = await availableSeats(pool, ev.id);
      rows.push(html`
        <tr data-event-id="${ev.id}">
          <td><a href="/events/${ev.id}">${ev.name}</a></td>
          <td>${formatDisplayDate(ev.startsAt)}</td>
          <td>${ev.venue}</td>
          <td>${formatBRL(ev.priceCents)}</td>
          <td>${seats > 0 ? seats : SOLD_OUT}</td>
        </tr>`);
    }
    return sendPage(reply, 'Vitrine', req.user, html`
      <h1>Vitrine</h1>
      <table>
        <thead><tr><th>Evento</th><th>Data</th><th>Local</th><th>Preço</th><th>Vagas disponíveis</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`);
  });

  app.get('/events/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ev = await getPublicEvent(id);
    if (!ev) return notFound(reply, req.user);
    return sendEventPage(reply, ev, req.user);
  });

  app.post('/events/:id/purchase', async (req, reply) => {
    const { id } = req.params as { id: string };
    // Visitante volta para a página do evento depois do login (não para a URL do POST).
    if (!req.user) return reply.redirect(`/login?next=${encodeURIComponent(`/events/${id}`)}`, 302);
    const user = requireRole(req, reply, 'participant');
    if (!user) return reply;

    const ev = await getPublicEvent(id);
    if (!ev) return notFound(reply, user);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const cardNumber = String(body.cardNumber ?? '').replace(/\s+/g, '');
    try {
      await purchaseTicket({ eventId: ev.id, buyerEmail: user.email, cardNumber, channel: 'web', userId: user.id });
    } catch (err) {
      if (!(err instanceof PurchaseError)) throw err;
      if (err.code === 'sold_out') return sendEventPage(reply, ev, user, { status: 409 });
      if (err.code === 'invalid_request') return sendEventPage(reply, ev, user, { status: 422, error: INVALID_CARD });
      return notFound(reply, user); // event_not_available (ex.: cancelado entre a leitura e a compra)
    }
    return reply.redirect('/me/tickets', 303);
  });

  app.get('/me/tickets', async (req, reply) => {
    const user = requireRole(req, reply, 'participant');
    if (!user) return reply;
    const tickets = await listTicketsByUser(pool, user.id);
    if (tickets.length === 0) {
      return sendPage(reply, 'Meus ingressos', user, html`<h1>Meus ingressos</h1><p>Você ainda não tem ingressos</p>`);
    }
    return sendPage(reply, 'Meus ingressos', user, html`
      <h1>Meus ingressos</h1>
      <p>Recarregue a página para ver o status mais recente.</p>
      <table>
        <thead><tr><th>Evento</th><th>Data</th><th>Status</th><th>Código</th><th>Check-in</th></tr></thead>
        <tbody>${tickets.map((t) => html`
          <tr data-ticket-code="${t.code}">
            <td>${t.eventName}</td>
            <td>${formatDisplayDate(new Date(t.eventStartsAt))}</td>
            <td data-status="${t.status}">${TICKET_STATUS_LABEL[t.status]}</td>
            <td><code>${t.code}</code></td>
            <td>${t.checkedIn ? 'check-in realizado' : ''}</td>
          </tr>`)}
        </tbody>
      </table>`);
  });
}
