import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp, teardown, closePool, waitFor, ORG_A, PARTICIPANT } from './helpers.ts';
import { pool } from '../src/db.ts';
import { config } from '../src/config.ts';
import { newId } from '../src/lib.ts';
import { purchaseTicket } from '../src/features/sales/service.ts';
import { processDueGatewayResponses } from '../src/features/sales/worker.ts';
import { isValidApiKey } from '../src/features/partner/routes.ts';

let app: FastifyInstance;
before(async () => { app = await setupTestApp(); });
after(async () => { await teardown(app); await closePool(); });

const KEY = () => config.partnerApiKey;
const AUTH = () => ({ 'x-api-key': KEY() });
const JSON_HEADERS = () => ({ ...AUTH(), 'content-type': 'application/json' });
const CARD = (last4: string) => `400000000000${last4}`;

async function createEvent(opts: { capacity?: number; priceCents?: number; status?: 'draft' | 'published' | 'cancelled'; name?: string; startsAt?: string } = {}) {
  const id = newId('evt');
  await pool.query(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, status, published_at, cancelled_at)
     VALUES ($1, $2, $3, COALESCE($7::timestamptz, now() + interval '30 days'), 'Local de teste', $4, $5, $6,
             CASE WHEN $6::text <> 'draft' THEN now() END, CASE WHEN $6::text = 'cancelled' THEN now() END)`,
    [id, ORG_A.id, opts.name ?? `Evento ${id}`, opts.capacity ?? 10, opts.priceCents ?? 15000, opts.status ?? 'published',
      opts.startsAt ?? null]);
  return id;
}

function listEvents(headers: Record<string, string> = AUTH()) {
  return app.inject({ method: 'GET', url: '/api/partner/events', headers });
}

function purchase(eventId: string, body: unknown, headers: Record<string, string> = JSON_HEADERS()) {
  return app.inject({
    method: 'POST', url: `/api/partner/events/${eventId}/purchases`, headers,
    payload: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function getTicketRoute(ticketId: string, headers: Record<string, string> = AUTH()) {
  return app.inject({ method: 'GET', url: `/api/partner/tickets/${ticketId}`, headers });
}

async function seatsOf(eventId: string): Promise<number | undefined> {
  const res = await listEvents();
  return (res.json() as any[]).find((e) => e.id === eventId)?.availableSeats;
}

function assertJson(res: { statusCode: number; headers: any; body: string }, status: number, body: unknown) {
  assert.equal(res.statusCode, status, res.body);
  assert.match(String(res.headers['content-type']), /^application\/json/);
  assert.deepEqual(JSON.parse(res.body), body);
}

const VALID = { buyerEmail: 'parceiro@example.com', cardNumber: CARD('0001') };

test('F05-AC1 / CF-08: as três rotas exigem X-Api-Key; sem ou com chave errada → 401 unauthorized', async () => {
  const eventId = await createEvent();
  const ok = await purchase(eventId, VALID);
  assert.equal(ok.statusCode, 202);
  const ticketId = ok.json().ticketId;

  const calls = [
    (h: Record<string, string>) => listEvents(h),
    (h: Record<string, string>) => purchase(eventId, VALID, { ...h, 'content-type': 'application/json' }),
    (h: Record<string, string>) => getTicketRoute(ticketId, h),
  ];
  for (const call of calls) {
    assertJson(await call({}), 401, { error: 'unauthorized' });
    assertJson(await call({ 'x-api-key': 'errada' }), 401, { error: 'unauthorized' });
    assertJson(await call({ 'x-api-key': '' }), 401, { error: 'unauthorized' });
    assertJson(await call({ 'x-api-key': `${KEY()}x` }), 401, { error: 'unauthorized' });
    assert.notEqual((await call(AUTH())).statusCode, 401);
  }
  // A chave é verificada antes do corpo: corpo inválido sem chave → 401, não 422.
  assertJson(await purchase(eventId, '{malformado', { 'content-type': 'application/json' }), 401, { error: 'unauthorized' });
  // Rota desconhecida do prefixo também exige chave.
  assertJson(await app.inject({ method: 'GET', url: '/api/partner/nada' }), 401, { error: 'unauthorized' });
  // Comparação usa a chave configurada (PARTNER_API_KEY do harness).
  assert.equal(isValidApiKey(KEY()), true);
  assert.equal(isValidApiKey(undefined), false);
  assert.equal(isValidApiKey(['a']), false);
});

test('F05-AC2 / CF-09: lista só publicados e não cancelados, com exatamente as 5 chaves do contrato', async () => {
  const draft = await createEvent({ status: 'draft', capacity: 2 });
  const cancelled = await createEvent({ status: 'cancelled' });
  const published = await createEvent({ capacity: 2, priceCents: 10000, name: 'Show da API', startsAt: '2026-12-05T21:00:00-03:00' });

  const res = await listEvents();
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-type']), /^application\/json/);
  const list = res.json() as any[];
  assert.ok(Array.isArray(list));
  const ids = list.map((e) => e.id);
  assert.ok(!ids.includes(draft), 'rascunho não aparece');
  assert.ok(!ids.includes(cancelled), 'cancelado não aparece');
  const item = list.find((e) => e.id === published);
  assert.deepEqual(item, {
    id: published, name: 'Show da API', startsAt: '2026-12-05T21:00:00-03:00', priceCents: 10000, availableSeats: 2,
  });
  for (const e of list) assert.deepEqual(Object.keys(e).sort(), ['availableSeats', 'id', 'name', 'priceCents', 'startsAt']);

  // Publicar o rascunho faz ele aparecer com availableSeats = lotação.
  await pool.query(`UPDATE events SET status = 'published', published_at = now() WHERE id = $1`, [draft]);
  assert.equal(await seatsOf(draft), 2);
});

test('F05-AC3: compra responde 202 {ticketId, code, status:"pending"} e decrementa availableSeats', async () => {
  const eventId = await createEvent({ capacity: 2 });
  const res = await purchase(eventId, { buyerEmail: 't2@example.com', cardNumber: CARD('0004') });
  assert.equal(res.statusCode, 202, res.body);
  assert.match(String(res.headers['content-type']), /^application\/json/);
  const body = res.json();
  assert.deepEqual(Object.keys(body).sort(), ['code', 'status', 'ticketId']);
  assert.match(body.ticketId, /^tkt_[a-z0-9]{10}$/);
  assert.match(body.code, /^[A-Z2-9]{8}$/);
  assert.equal(body.status, 'pending');
  assert.equal(await seatsOf(eventId), 1);
  const row = (await pool.query(`SELECT channel, user_id, buyer_email FROM tickets WHERE id = $1`, [body.ticketId])).rows[0];
  assert.deepEqual(row, { channel: 'partner', user_id: null, buyer_email: 't2@example.com' });
});

test('F05-AC3: erros da compra na ordem 422 invalid_request → 404 event_not_available → 409 sold_out', async () => {
  const eventId = await createEvent({ capacity: 1 });
  const draft = await createEvent({ status: 'draft' });
  const cancelled = await createEvent({ status: 'cancelled' });
  const invalid = { error: 'invalid_request' };
  const before = await seatsOf(eventId);

  // 422: corpo inválido em todas as formas
  assertJson(await purchase(eventId, { buyerEmail: 'a@example.com', cardNumber: '123' }), 422, invalid);
  assertJson(await purchase(eventId, { cardNumber: CARD('0001') }), 422, invalid);
  assertJson(await purchase(eventId, { buyerEmail: 'a@example.com' }), 422, invalid);
  assertJson(await purchase(eventId, { buyerEmail: 'x', cardNumber: CARD('0001') }), 422, invalid);
  assertJson(await purchase(eventId, { buyerEmail: 'a@example.com', cardNumber: 4000000000000001 }), 422, invalid);
  assertJson(await purchase(eventId, { buyerEmail: 'a@example.com', cardNumber: '4000 0000 0000 0001' }), 422, invalid);
  assertJson(await purchase(eventId, { buyerEmail: 'a@example.com', cardNumber: '40000000000000011' }), 422, invalid);
  assertJson(await purchase(eventId, '{"buyerEmail": "a@example.com",'), 422, invalid); // JSON malformado
  assertJson(await purchase(eventId, ''), 422, invalid); // corpo vazio
  assertJson(await purchase(eventId, '[]'), 422, invalid);
  assertJson(await purchase(eventId, 'null'), 422, invalid);
  assertJson(await purchase(eventId, '"texto"'), 422, invalid);
  // sem Content-Type JSON nunca vira 400/415
  assertJson(await purchase(eventId, JSON.stringify(VALID), { ...AUTH(), 'content-type': 'text/plain' }), 422, invalid);
  assertJson(await purchase(eventId, new URLSearchParams(VALID).toString(),
    { ...AUTH(), 'content-type': 'application/x-www-form-urlencoded' }), 422, invalid);
  assertJson(await app.inject({ method: 'POST', url: `/api/partner/events/${eventId}/purchases`, headers: AUTH() }), 422, invalid);
  assert.equal(await seatsOf(eventId), before, 'nenhum 422 ocupa vaga');

  // ordem: evento inexistente + corpo inválido → 422; com corpo válido → 404
  assertJson(await purchase('evt_inexistente', { buyerEmail: 'x', cardNumber: CARD('0001') }), 422, invalid);
  assertJson(await purchase('evt_inexistente', '{malformado'), 422, invalid);
  assertJson(await purchase('evt_inexistente', VALID), 404, { error: 'event_not_available' });
  assertJson(await purchase(draft, VALID), 404, { error: 'event_not_available' });
  assertJson(await purchase(cancelled, VALID), 404, { error: 'event_not_available' });

  // esgota e então 409; corpo inválido em evento esgotado continua 422; rascunho esgotado é 404
  assert.equal((await purchase(eventId, VALID)).statusCode, 202);
  assertJson(await purchase(eventId, VALID), 409, { error: 'sold_out' });
  assertJson(await purchase(eventId, { buyerEmail: 'x', cardNumber: CARD('0001') }), 422, invalid);
  assert.equal(await seatsOf(eventId), 0);
});

test('F05-AC4: consulta de ingresso da API e da vitrine (canal web); inexistente → 404 ticket_not_found', async () => {
  const eventId = await createEvent();
  const created = (await purchase(eventId, VALID)).json();
  const res = await getTicketRoute(created.ticketId);
  assertJson(res, 200, { ticketId: created.ticketId, code: created.code, eventId, status: 'pending', checkedIn: false });

  // ingresso comprado na vitrine (canal web, com usuário) também é consultável
  const web = await purchaseTicket({
    eventId, buyerEmail: PARTICIPANT.email, cardNumber: CARD('0001'), channel: 'web', userId: PARTICIPANT.id,
  });
  assertJson(await getTicketRoute(web.id), 200, { ticketId: web.id, code: web.code, eventId, status: 'pending', checkedIn: false });

  // status reflete o gateway e o check-in
  await waitFor(async () => { await processDueGatewayResponses(); return (await getTicketRoute(web.id)).json().status === 'confirmed'; });
  await pool.query(`UPDATE tickets SET checked_in_at = now() WHERE id = $1`, [web.id]);
  assertJson(await getTicketRoute(web.id), 200, { ticketId: web.id, code: web.code, eventId, status: 'confirmed', checkedIn: true });

  assertJson(await getTicketRoute('tkt_inexistente'), 404, { error: 'ticket_not_found' });
});

test('CF-10: compras pela API ocupam vaga, viram confirmed/declined pelo gateway e a recusa devolve a vaga', async () => {
  const eventId = await createEvent({ capacity: 3 });
  const approved = (await purchase(eventId, { buyerEmail: 'a@example.com', cardNumber: CARD('0001') })).json();
  const declined = (await purchase(eventId, { buyerEmail: 'b@example.com', cardNumber: CARD('0004') })).json();
  assert.equal(await seatsOf(eventId), 1, 'pendentes ocupam vaga');

  const status = async (id: string) => (await getTicketRoute(id)).json().status;
  await waitFor(async () => {
    await processDueGatewayResponses();
    return (await status(approved.ticketId)) === 'confirmed' && (await status(declined.ticketId)) === 'declined';
  });
  assert.equal(await seatsOf(eventId), 2, 'recusa devolve a vaga; confirmado continua ocupando');
});

async function burst(round: number) {
  const eventId = await createEvent({ capacity: 5, name: `Rajada ${round}` });
  const responses = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    purchase(eventId, { buyerEmail: `carga${round}-${i}@example.com`, cardNumber: CARD('0001') })));
  const counts: Record<number, number> = {};
  for (const r of responses) counts[r.statusCode] = (counts[r.statusCode] ?? 0) + 1;
  assert.deepEqual(counts, { 202: 5, 409: 25 }, `rodada ${round}`);
  for (const r of responses.filter((x) => x.statusCode === 409)) assert.deepEqual(r.json(), { error: 'sold_out' });
  assert.equal(await seatsOf(eventId), 0);
  const n = (await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1`, [eventId])).rows[0].n;
  assert.equal(n, 5);
}

test('F05-AC5 / CF-11: 30 compras simultâneas em lotação 5 → exatamente 5×202 e 25×409 (rodada 1)', async () => {
  await burst(1);
});

test('F05-AC5 / CF-11: 30 compras simultâneas em lotação 5 → exatamente 5×202 e 25×409 (rodada 2)', async () => {
  await burst(2);
});
