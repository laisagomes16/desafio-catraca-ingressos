// CF-03 (F02 ↔ F03): vagas ocupadas por compras de F03 valem para a regra de lotação de F02 (R03, R05),
// e a disponibilidade de F03 reflete a lotação editada em F02.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp, teardown, closePool, login, form, waitFor, ORG_A } from './helpers.ts';
import { pool } from '../src/db.ts';
import { formatInputDate } from '../src/lib.ts';
import { purchaseTicket, availableSeats, getTicket } from '../src/features/sales/service.ts';
import { processDueGatewayResponses } from '../src/features/sales/worker.ts';
import { getEvent } from '../src/features/events/repo.ts';

let app: FastifyInstance;
let cookieA: string;
const FUT = formatInputDate(new Date(Date.now() + 30 * 24 * 3600 * 1000));

before(async () => { app = await setupTestApp(); cookieA = await login(app, ORG_A.email, ORG_A.password); });
after(async () => { await teardown(app); await closePool(); });

async function post(url: string, data: Record<string, string | number>) {
  const f = form(data);
  return app.inject({ method: 'POST', url, payload: f.payload, headers: { ...f.headers, cookie: cookieA } });
}
const fields = (capacity: number, price = '100,00') => ({ name: 'CF03', startsAt: FUT, venue: 'Porão', capacity, price });

test('CF-03: compras pendentes de F03 bloqueiam reduzir lotação em F02; aumento reflete em availableSeats', async () => {
  const created = await post('/org/events', fields(2));
  assert.equal(created.statusCode, 303);
  const id = String(created.headers.location).split('/').pop()!;
  assert.equal((await post(`/org/events/${id}/publish`, {})).statusCode, 303);

  // Duas compras pendentes com cartões lentos (0003 aprova, 0004 recusa; 300–400 ms na escala de teste)
  const t1 = await purchaseTicket({ eventId: id, buyerEmail: 'a@example.com', cardNumber: '4000000000000003', channel: 'partner' });
  const t2 = await purchaseTicket({ eventId: id, buyerEmail: 'b@example.com', cardNumber: '4000000000000004', channel: 'partner' });
  assert.equal(t1.status, 'pending');
  assert.equal(t2.status, 'pending');
  assert.equal(await availableSeats(pool, id), 0);

  // F02 rejeita lotação 1 (< 2 ocupadas)
  const reduce = await post(`/org/events/${id}`, fields(1));
  assert.equal(reduce.statusCode, 422);
  assert.match(reduce.body, /A lotação não pode ser menor que as vagas ocupadas \(2\)/);
  assert.equal((await getEvent(pool, id))!.capacity, 2);

  // F02 aceita aumentar e mudar preço; F03 enxerga a nova lotação e cobra o novo preço só nas compras novas
  const grow = await post(`/org/events/${id}`, fields(3, '150,00'));
  assert.equal(grow.statusCode, 303);
  assert.equal(await availableSeats(pool, id), 1);
  const t3 = await purchaseTicket({ eventId: id, buyerEmail: 'c@example.com', cardNumber: '4000000000000001', channel: 'web' });
  assert.equal(t3.priceCents, 15000);
  assert.equal((await getTicket(pool, t1.id))!.priceCents, 10000);
  assert.equal(await availableSeats(pool, id), 0);

  // Recusa do gateway (0004) libera vaga; a redução para 2 passa a ser aceita (t1 + t3 ocupam)
  await waitFor(async () => { await processDueGatewayResponses(); return (await getTicket(pool, t2.id))!.status === 'declined'; }, 10000);
  assert.equal(await availableSeats(pool, id), 1);
  const reduce2 = await post(`/org/events/${id}`, fields(2, '150,00'));
  assert.equal(reduce2.statusCode, 303);
  assert.equal(await availableSeats(pool, id), 0);
});
