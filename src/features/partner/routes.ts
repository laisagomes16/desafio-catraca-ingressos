import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../../config.ts';
import { pool } from '../../db.ts';
import { formatApiDate } from '../../lib.ts';
import { listPublishedEvents } from '../events/repo.ts';
import { PurchaseError, availableSeats, getTicket, purchaseTicket } from '../sales/service.ts';

/** F05 — API de parceiros (contrato fixo do brief). Tudo sob `/api/partner`, autenticado por `X-Api-Key`. */

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/** Comparação em tempo constante: compara os SHA-256 (mesmo tamanho), sem vazar o comprimento da chave. */
export function isValidApiKey(provided: unknown): boolean {
  if (typeof provided !== 'string' || provided.length === 0) return false;
  return timingSafeEqual(digest(provided), digest(config.partnerApiKey));
}

const JSON_CONTENT_TYPE = /^\s*application\/json\s*(;|$)/i;

function invalidRequest(reply: FastifyReply) {
  return reply.code(422).send({ error: 'invalid_request' });
}

async function partnerRoutes(api: FastifyInstance) {
  // Autenticação antes de qualquer parse de corpo (onRequest), inclusive para rotas inexistentes do prefixo.
  api.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isValidApiKey(request.headers['x-api-key'])) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  // Erros de parse/conteúdo do Fastify (JSON malformado, corpo vazio, Content-Type não suportado, corpo grande)
  // viram 422 invalid_request — nunca 400/413/415. Demais erros: 500 JSON.
  api.setErrorHandler((err: any, request, reply) => {
    const status = Number(err?.statusCode);
    if (status >= 400 && status < 500) return invalidRequest(reply);
    request.log.error(err);
    return reply.code(500).send({ error: 'internal_error' });
  });

  api.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }));

  api.get('/events', async (_request, reply) => {
    const events = await listPublishedEvents(pool);
    const out = [];
    for (const e of events) {
      if (e.status !== 'published' || e.cancelledAt) continue;
      out.push({
        id: e.id,
        name: e.name,
        startsAt: formatApiDate(e.startsAt),
        priceCents: e.priceCents,
        availableSeats: await availableSeats(pool, e.id),
      });
    }
    return reply.code(200).send(out);
  });

  api.post<{ Params: { eventId: string } }>('/events/:eventId/purchases', async (request, reply) => {
    const body = request.body as any;
    if (!JSON_CONTENT_TYPE.test(String(request.headers['content-type'] ?? ''))
      || body === null || typeof body !== 'object' || Array.isArray(body)
      || typeof body.buyerEmail !== 'string' || typeof body.cardNumber !== 'string') {
      return invalidRequest(reply);
    }
    try {
      // purchaseTicket valida e-mail e cartão antes de tocar no banco (422), depois evento (404) e vaga (409).
      const t = await purchaseTicket({
        eventId: request.params.eventId,
        buyerEmail: body.buyerEmail,
        cardNumber: body.cardNumber,
        channel: 'partner',
        userId: null,
      });
      return reply.code(202).send({ ticketId: t.id, code: t.code, status: 'pending' });
    } catch (err) {
      if (err instanceof PurchaseError) {
        if (err.code === 'invalid_request') return invalidRequest(reply);
        if (err.code === 'event_not_available') return reply.code(404).send({ error: 'event_not_available' });
        return reply.code(409).send({ error: 'sold_out' });
      }
      throw err;
    }
  });

  api.get<{ Params: { ticketId: string } }>('/tickets/:ticketId', async (request, reply) => {
    const t = await getTicket(pool, request.params.ticketId);
    if (!t) return reply.code(404).send({ error: 'ticket_not_found' });
    return reply.code(200).send({
      ticketId: t.id,
      code: t.code,
      eventId: t.eventId,
      status: t.status,
      checkedIn: t.checkedIn,
    });
  });
}

/** Registrado por server.ts; encapsula as rotas no prefixo `/api/partner`. */
export async function partnerPlugin(app: FastifyInstance) {
  await app.register(partnerRoutes, { prefix: '/api/partner' });
}
