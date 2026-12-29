import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp, teardown, closePool, waitFor, ORG_A, PARTICIPANT } from './helpers.ts';
import { pool, withTx } from '../src/db.ts';
import { config } from '../src/config.ts';
import { newId, newTicketCode } from '../src/lib.ts';
import { occupiedSeats } from '../src/occupancy.ts';
import { simulateGateway } from '../src/features/sales/gateway.ts';
import {
  PurchaseError, availableSeats, cancelEventTickets, getTicket, getTicketByCode, isValidCardNumber,
  listTicketsByUser, purchaseTicket, type PurchaseErrorCode,
} from '../src/features/sales/service.ts';
import { processDueGatewayResponses, startGatewayWorker } from '../src/features/sales/worker.ts';

let app: FastifyInstance;
before(async () => { app = await setupTestApp(); });
after(async () => { await teardown(app); await closePool(); });

const CARD = (last4: string) => `411111111111${last4}`;

/** F02 é paralela: eventos de teste entram direto na tabela `events`. */
async function createEvent(opts: { capacity?: number; priceCents?: number; status?: 'draft' | 'published' | 'cancelled'; name?: string } = {}) {
  const id = newId('evt');
  await pool.query(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, status)
     VALUES ($1, $2, $3, now() + interval '30 days', 'Local de teste', $4, $5, $6)`,
    [id, ORG_A.id, opts.name ?? `Evento ${id}`, opts.capacity ?? 10, opts.priceCents ?? 15000, opts.status ?? 'published']);
  return id;
}

function buy(eventId: string, last4 = '0001', extra: { buyerEmail?: string; userId?: string | null; channel?: 'web' | 'partner' } = {}) {
  return purchaseTicket({
    eventId, buyerEmail: extra.buyerEmail ?? 'comprador@example.com', cardNumber: CARD(last4),
    channel: extra.channel ?? 'web', userId: extra.userId ?? null,
  });
}

async function expectPurchaseError(p: Promise<unknown>, code: PurchaseErrorCode) {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof PurchaseError, `esperava PurchaseError, veio ${err}`);
    assert.equal(err.code, code);
    return true;
  });
}

async function ticketCount(eventId?: string) {
  const r = eventId
    ? await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1`, [eventId])
    : await pool.query(`SELECT count(*)::int AS n FROM tickets`);
  return r.rows[0].n as number;
}

test('F03-AC1: compra nasce pending, com código e preço vigente, sem esperar o gateway (cartão 0003 em escala 1)', async () => {
  const eventId = await createEvent({ priceCents: 35000 });
  await pool.query(`UPDATE events SET price_cents = 42000 WHERE id = $1`, [eventId]); // preço vigente
  const saved = config.gatewayDelayScale;
  config.gatewayDelayScale = 1;
  let t;
  const started = Date.now();
  try {
    t = await buy(eventId, '0003', { userId: PARTICIPANT.id, channel: 'web' });
  } finally {
    config.gatewayDelayScale = saved;
  }
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1000, `compra levou ${elapsed} ms`);
  assert.equal(t.status, 'pending');
  assert.match(t.id, /^tkt_[a-z0-9]{10}$/);
  assert.match(t.code, /^[A-Z2-9]{8}$/);
  assert.equal(t.priceCents, 42000);
  assert.equal(t.eventId, eventId);
  assert.equal(t.userId, PARTICIPANT.id);
  assert.equal(t.channel, 'web');
  assert.equal(t.checkedIn, false);
  assert.equal(t.checkedInAt, null);
  const row = (await pool.query(
    `SELECT card_last4, gateway_outcome, extract(epoch FROM gateway_respond_at - created_at) * 1000 AS delay_ms
       FROM tickets WHERE id = $1`, [t.id])).rows[0];
  assert.equal(row.card_last4, '0003');
  assert.equal(row.gateway_outcome, 'approved');
  assert.ok(Number(row.delay_ms) >= 29900 && Number(row.delay_ms) <= 40500, `atraso ${row.delay_ms}`);

  // consultas
  assert.deepEqual(await getTicket(pool, t.id), t);
  assert.deepEqual(await getTicketByCode(pool, t.code.toLowerCase()), t);
  assert.equal(await getTicket(pool, 'tkt_inexistente'), null);
  assert.equal(await getTicketByCode(pool, 'ZZZZZZZZ'), null);
  const t2 = await buy(eventId, '0003', { userId: PARTICIPANT.id });
  const mine = await listTicketsByUser(pool, PARTICIPANT.id);
  assert.equal(mine[0]!.id, t2.id);
  assert.equal(mine[1]!.id, t.id);
  assert.equal(mine[0]!.eventName, `Evento ${eventId}`);
  assert.ok(mine[0]!.eventStartsAt instanceof Date);
});

test('F03-AC2: pendente ocupa vaga; disponíveis = lotação − (pendentes + confirmados); cancelado = 0', async () => {
  const eventId = await createEvent({ capacity: 2 });
  assert.equal(await availableSeats(pool, eventId), 2);
  const t = await buy(eventId, '0003');
  assert.equal(t.status, 'pending');
  assert.equal(await occupiedSeats(pool, eventId), 1);
  assert.equal(await availableSeats(pool, eventId), 1);
  await pool.query(`UPDATE tickets SET status = 'confirmed' WHERE id = $1`, [t.id]);
  await buy(eventId, '0003');
  assert.equal(await availableSeats(pool, eventId), 0);
  await pool.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [eventId]);
  assert.equal(await availableSeats(pool, eventId), 0);
  assert.equal(await availableSeats(pool, 'evt_inexistente'), 0);
  const draft = await createEvent({ capacity: 3, status: 'draft' });
  assert.equal(await availableSeats(pool, draft), 3);
});

test('F03-AC3: tabela do gateway por final do cartão, faixas em escala 1 e escala reduzida', () => {
  const cases = [
    { card: CARD('0001'), outcome: 'approved', min: 2000, max: 5000 },
    { card: CARD('0002'), outcome: 'declined', min: 2000, max: 5000 },
    { card: CARD('0003'), outcome: 'approved', min: 30000, max: 40000 },
    { card: CARD('0004'), outcome: 'declined', min: 30000, max: 40000 },
    { card: CARD('9999'), outcome: 'declined', min: 2000, max: 5000 },
  ] as const;
  for (const c of cases) {
    const lo = simulateGateway(c.card, { scale: 1, random: () => 0 });
    const hi = simulateGateway(c.card, { scale: 1, random: () => 0.999999 });
    assert.equal(lo.outcome, c.outcome, c.card);
    assert.equal(hi.outcome, c.outcome, c.card);
    assert.equal(lo.delayMs, c.min, c.card);
    assert.equal(hi.delayMs, c.max, c.card);
    for (let i = 0; i < 200; i++) {
      const r = simulateGateway(c.card, { scale: 1 });
      assert.ok(r.delayMs >= c.min && r.delayMs <= c.max, `${c.card}: ${r.delayMs}`);
    }
    const mid = simulateGateway(c.card, { scale: 1, random: () => 0.5 });
    const scaled = simulateGateway(c.card, { scale: 0.01, random: () => 0.5 });
    assert.equal(scaled.delayMs, Math.round(mid.delayMs * 0.01), c.card);
    assert.equal(scaled.outcome, c.outcome);
  }
  // sem scale explícito usa config.gatewayDelayScale (0.01 nos gates, 1 no modo padrão)
  const d = simulateGateway(CARD('0001'), { random: () => 0 });
  assert.equal(d.delayMs, Math.round(2000 * config.gatewayDelayScale));
});

test('F03-AC4: aprovação → confirmed; recusa → declined e a vaga é liberada', async () => {
  const eventId = await createEvent({ capacity: 2 });
  const approved = await buy(eventId, '0001');
  const declined = await buy(eventId, '0002');
  assert.equal(await availableSeats(pool, eventId), 0);
  await expectPurchaseError(buy(eventId, '0001'), 'sold_out');

  const worker = startGatewayWorker(10);
  try {
    await waitFor(async () => (await getTicket(pool, declined.id))!.status !== 'pending'
      && (await getTicket(pool, approved.id))!.status !== 'pending', 5000);
  } finally {
    worker.stop();
  }
  assert.equal((await getTicket(pool, approved.id))!.status, 'confirmed');
  assert.equal((await getTicket(pool, declined.id))!.status, 'declined');
  assert.equal(await availableSeats(pool, eventId), 1);
  const again = await buy(eventId, '0001');
  assert.equal(again.status, 'pending');
});

test('F03-AC5: cartão sem exatamente 16 dígitos é rejeitado antes de criar o ingresso', async () => {
  const eventId = await createEvent({ capacity: 5 });
  const before = await ticketCount();
  for (const cardNumber of ['123', '12345678901234567', '41111111111100a1', '', ' 4111111111110001', '4111 1111 1111 0001']) {
    await expectPurchaseError(
      purchaseTicket({ eventId, buyerEmail: 'a@example.com', cardNumber, channel: 'web' }), 'invalid_request');
  }
  await expectPurchaseError(
    purchaseTicket({ eventId, buyerEmail: 'a@example.com', cardNumber: 4111111111110001 as any, channel: 'web' }), 'invalid_request');
  await expectPurchaseError(
    purchaseTicket({ eventId, buyerEmail: 'nao-email', cardNumber: CARD('0001'), channel: 'web' }), 'invalid_request');
  assert.equal(await ticketCount(), before);
  assert.equal(isValidCardNumber('4111111111110001'), true);
  assert.equal(isValidCardNumber('411111111111000'), false);
  assert.equal(isValidCardNumber(null), false);
});

test('F03-AC6: 30 compras simultâneas em lotação 5 → exatamente 5 sucessos, em 5 eventos novos', async () => {
  for (let round = 0; round < 5; round++) {
    const eventId = await createEvent({ capacity: 5 });
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) => buy(eventId, '0003', { buyerEmail: `c${round}-${i}@example.com` })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const fails = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(ok.length, 5, `rodada ${round}: ${ok.length} sucessos`);
    assert.equal(fails.length, 25);
    for (const f of fails) {
      assert.ok(f.reason instanceof PurchaseError, String(f.reason));
      assert.equal(f.reason.code, 'sold_out');
    }
    assert.equal(await ticketCount(eventId), 5);
    assert.equal(await occupiedSeats(pool, eventId), 5);
    assert.equal(await availableSeats(pool, eventId), 0);
  }
});

test('F03-AC7: evento inexistente, rascunho ou cancelado → event_not_available; ordem dos erros', async () => {
  const draft = await createEvent({ status: 'draft' });
  const cancelled = await createEvent({ status: 'cancelled' });
  await expectPurchaseError(buy('evt_inexistente'), 'event_not_available');
  await expectPurchaseError(buy(draft), 'event_not_available');
  await expectPurchaseError(buy(cancelled), 'event_not_available');

  // invalid_request antes de event_not_available
  await expectPurchaseError(
    purchaseTicket({ eventId: 'evt_inexistente', buyerEmail: 'a@example.com', cardNumber: '123', channel: 'web' }), 'invalid_request');
  // event_not_available antes de sold_out: evento lotado e depois cancelado
  const full = await createEvent({ capacity: 1 });
  await buy(full, '0003');
  await expectPurchaseError(buy(full), 'sold_out');
  await expectPurchaseError(
    purchaseTicket({ eventId: full, buyerEmail: 'a@example.com', cardNumber: '12', channel: 'web' }), 'invalid_request');
  await pool.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [full]);
  await expectPurchaseError(buy(full), 'event_not_available');
  const msg = await buy(await createEvent({ capacity: 1, status: 'published' }), '0003')
    .then((t) => buy(t.eventId)).catch((e: PurchaseError) => e.message);
  assert.equal(msg, 'Ingressos esgotados');
});

test('F03-AC8: cancelEventTickets estorna confirmados, cancela pendentes; resposta tardia não muda nada', async () => {
  const eventId = await createEvent({ capacity: 5 });
  const confirmed = await buy(eventId, '0001');
  const declined = await buy(eventId, '0002');
  await waitFor(async () => {
    await processDueGatewayResponses();
    return (await getTicket(pool, confirmed.id))!.status === 'confirmed'
      && (await getTicket(pool, declined.id))!.status === 'declined';
  }, 5000);
  const pendingApproved = await buy(eventId, '0003');
  const pendingDeclined = await buy(eventId, '0004');

  const res = await withTx(async (tx) => {
    await tx.query(`SELECT id FROM events WHERE id = $1 FOR UPDATE`, [eventId]);
    await tx.query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [eventId]);
    return cancelEventTickets(tx, eventId);
  });
  assert.deepEqual(res, { refunded: 1, cancelled: 2 });
  assert.equal((await getTicket(pool, confirmed.id))!.status, 'refunded');
  assert.equal((await getTicket(pool, declined.id))!.status, 'declined');
  assert.equal((await getTicket(pool, pendingApproved.id))!.status, 'cancelled');
  assert.equal((await getTicket(pool, pendingDeclined.id))!.status, 'cancelled');

  // a resposta do gateway "chega" depois do cancelamento
  await pool.query(`UPDATE tickets SET gateway_respond_at = clock_timestamp() - interval '1 second' WHERE id = ANY($1)`,
    [[pendingApproved.id, pendingDeclined.id]]);
  await processDueGatewayResponses();
  assert.equal((await getTicket(pool, pendingApproved.id))!.status, 'cancelled');
  assert.equal((await getTicket(pool, pendingDeclined.id))!.status, 'cancelled');
  assert.equal((await getTicket(pool, confirmed.id))!.status, 'refunded');
  assert.equal(await availableSeats(pool, eventId), 0);
});

test('CF-02: ingresso gravado no schema de F01 com id tkt_ e código único de 8 caracteres', async () => {
  const eventId = await createEvent({ capacity: 3 });
  const t = await buy(eventId, '0001', { channel: 'partner', buyerEmail: 'parceiro@example.com' });
  assert.match(t.id, /^tkt_[a-z0-9]{10}$/);
  const row = (await pool.query(`SELECT * FROM tickets WHERE id = $1`, [t.id])).rows[0];
  assert.equal(row.code, t.code);
  assert.equal(row.status, 'pending');
  assert.equal(row.channel, 'partner');
  assert.equal(row.buyer_email, 'parceiro@example.com');
  assert.equal(row.user_id, null);
  const codes = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const c = newTicketCode();
    assert.match(c, /^[A-Z2-9]{8}$/);
    codes.add(c);
  }
  assert.equal(codes.size, 1000);
});

test('worker: não derruba o processo em erro e para com stop()', async () => {
  const w = startGatewayWorker(5);
  w.stop();
  w.stop();
  assert.equal(typeof (await processDueGatewayResponses()), 'number');
});
