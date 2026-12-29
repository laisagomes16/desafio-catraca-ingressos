import type { FastifyReply, FastifyRequest } from 'fastify';
import { html, raw, sendPage, type SafeHtml } from '../../html.ts';
import {
  EVENT_STATUS_LABEL, formatBRL, formatDisplayDate, formatInputDate, parseBRLToCents, parseLocalDateTime,
} from '../../lib.ts';
import type { EventRecord } from './repo.ts';

// ---------- Mensagens (texto exato da spec) ----------
export const MSG_PAST_DATE = 'A data de início precisa estar no futuro';
export const MSG_CANCELLED = 'Evento cancelado não pode ser editado';
export const MSG_NOT_DRAFT = 'Só eventos em rascunho podem ser publicados';
export const MSG_NOT_FOUND = 'Evento não encontrado';
export const msgCapacityBelowOccupied = (n: number) => `A lotação não pode ser menor que as vagas ocupadas (${n})`;

// ---------- Formulário de evento (R01) ----------
export interface EventFormValues { name: string; startsAt: Date; venue: string; capacity: number; priceCents: number }
/** Valores crus do formulário, para reexibir após erro. */
export interface EventFormRaw { name: string; startsAt: string; venue: string; capacity: string; price: string }
export type EventFormResult = { ok: true; values: EventFormValues } | { ok: false; error: string };

export function rawEventForm(body: unknown): EventFormRaw {
  const b = (body ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : '');
  return { name: s('name'), startsAt: s('startsAt'), venue: s('venue'), capacity: s('capacity'), price: s('price') };
}

/** Validação pura do formulário de criação/edição. `now` injetável para testes. */
export function parseEventForm(body: unknown, now: Date = new Date()): EventFormResult {
  const raw = rawEventForm(body);
  const name = raw.name.trim();
  if (!name) return { ok: false, error: 'Informe o nome do evento' };
  const startsAt = parseLocalDateTime(raw.startsAt);
  if (!startsAt) return { ok: false, error: 'Informe uma data de início válida' };
  if (startsAt.getTime() <= now.getTime()) return { ok: false, error: MSG_PAST_DATE };
  const venue = raw.venue.trim();
  if (!venue) return { ok: false, error: 'Informe o local do evento' };
  const capStr = raw.capacity.trim();
  const capacity = /^\d+$/.test(capStr) ? Number(capStr) : NaN;
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 2147483647) {
    return { ok: false, error: 'A lotação precisa ser um número inteiro maior ou igual a 1' };
  }
  const priceCents = parseBRLToCents(raw.price);
  if (priceCents === null || priceCents <= 0 || priceCents > 2147483647) {
    return { ok: false, error: 'O preço precisa ser um valor maior que zero (ex.: 100,00)' };
  }
  return { ok: true, values: { name, startsAt, venue, capacity, priceCents } };
}

export function rawFromEvent(e: EventRecord): EventFormRaw {
  return {
    name: e.name,
    startsAt: formatInputDate(e.startsAt),
    venue: e.venue,
    capacity: String(e.capacity),
    price: formatBRL(e.priceCents).replace(/^R\$\s*/, ''),
  };
}

/** Campos do formulário (criação e edição). */
export function eventFormFields(v: EventFormRaw): SafeHtml {
  return html`
    <label>Nome <input type="text" name="name" value="${v.name}" required></label>
    <label>Data e hora de início (horário de Brasília) <input type="datetime-local" name="startsAt" value="${v.startsAt}" required></label>
    <label>Local <input type="text" name="venue" value="${v.venue}" required></label>
    <label>Lotação <input type="number" name="capacity" min="1" step="1" value="${v.capacity}" required></label>
    <label>Preço (R$) <input type="text" name="price" inputmode="decimal" placeholder="100,00" value="${v.price}" required></label>`;
}

// ---------- Seções registradas (ponto de extensão para F06) ----------
export type ManagementSection = (event: EventRecord, req: FastifyRequest) => Promise<SafeHtml>;
const sections: ManagementSection[] = [];

/** F06 registra check-in, painel e cancelamento; renderizadas em ordem de registro, após a edição. */
export function registerManagementSection(section: ManagementSection): void {
  sections.push(section);
}

export function sendNotFound(req: FastifyRequest, reply: FastifyReply): FastifyReply {
  return sendPage(reply, MSG_NOT_FOUND, req.user, html`<h1>${MSG_NOT_FOUND}</h1><p><a href="/org">Voltar aos meus eventos</a></p>`, 404);
}

/**
 * Depois de um POST (check-in, edição), o navegador mantém a rolagem e a mensagem do topo ficaria fora da tela.
 * Com flash ou erro, a página volta ao topo ao carregar (achado no teste pela interface no Chrome).
 */
const SCROLL_TO_TOP = raw('<script>history.scrollRestoration="manual";addEventListener("load",function(){setTimeout(function(){window.scrollTo(0,0)},0)});</script>');

/** Página de gestão do evento (R04). */
export async function renderManagementPage(
  req: FastifyRequest, reply: FastifyReply, event: EventRecord,
  opts: { flash?: string; error?: string; status?: number } = {},
): Promise<FastifyReply> {
  const id = event.id;
  const editable = event.status !== 'cancelled';
  const rendered: SafeHtml[] = [];
  for (const section of sections) rendered.push(await section(event, req));

  const body = html`
    ${opts.flash ? html`<p class="message" id="flash">${opts.flash}</p>` : ''}
    ${opts.error ? html`<p class="error">${opts.error}</p>` : ''}
    <p><a href="/org">← Meus eventos</a></p>
    <h1>${event.name}</h1>
    <section id="event-details">
      <p>Status: <strong id="event-status">${EVENT_STATUS_LABEL[event.status]}</strong></p>
      <p>Data: ${formatDisplayDate(event.startsAt)}</p>
      <p>Local: ${event.venue}</p>
      <p>Lotação: ${event.capacity}</p>
      <p>Preço: ${formatBRL(event.priceCents)}</p>
    </section>
    ${editable ? html`
    <section id="event-edit">
      <h2>Editar evento</h2>
      <form method="post" action="/org/events/${id}">
        ${eventFormFields(rawFromEvent(event))}
        <button type="submit">Salvar alterações</button>
      </form>
    </section>` : html`<p>Este evento foi cancelado e não pode mais ser editado nem publicado.</p>`}
    ${event.status === 'draft' ? html`
    <section id="event-publish">
      <form method="post" action="/org/events/${id}/publish"><button type="submit">Publicar</button></form>
    </section>` : ''}
    ${rendered}
    ${opts.flash || opts.error ? SCROLL_TO_TOP : ''}`;
  return sendPage(reply, event.name, req.user, body, opts.status ?? 200);
}
