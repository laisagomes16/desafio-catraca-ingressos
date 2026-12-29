import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp, teardown, closePool, login, form, waitFor, ORG_A, ORG_B, PARTICIPANT } from './helpers.ts';
import { pool } from '../src/db.ts';
import { config } from '../src/config.ts';
import { formatInputDate } from '../src/lib.ts';
import { getEvent, listPublishedEvents } from '../src/features/events/repo.ts';
import { PurchaseError, getTicket, purchaseTicket, type Ticket } from '../src/features/sales/service.ts';
import { processDueGatewayResponses } from '../src/features/sales/worker.ts';
import { getDashboard } from '../src/features/operations/dashboard.ts';

let app: FastifyInstance;
let cookieA: string;
let cookieB: string;
let cookieP: string;

const FUT = formatInputDate(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));

before(async () => {
  app = await setupTestApp();
  cookieA = await login(app, ORG_A.email, ORG_A.password);
  cookieB = await login(app, ORG_B.email, ORG_B.password);
  cookieP = await login(app, PARTICIPANT.email, PARTICIPANT.password);
});
after(async () => { await teardown(app); await closePool(); });

// ---------- helpers ----------
function evForm(over: Record<string, string | number> = {}) {
  return { name: 'Show', startsAt: FUT, venue: 'Porão', capacity: 10, price: '100,00', ...over };
}

async function post(url: string, cookie?: string, data: Record<string, string | number> = {}) {
  const f = form(data);
  return app.inject({ method: 'POST', url, payload: f.payload, headers: { ...f.headers, ...(cookie ? { cookie } : {}) } });
}

async function get(url: string, cookie?: string) {
  return app.inject({ url, headers: cookie ? { cookie } : {} });
}

/** Evento criado e publicado pelas rotas de F02. */
async function createPublished(cookie: string, over: Record<string, string | number> = {}): Promise<string> {
  const res = await post('/org/events', cookie, evForm(over));
  assert.equal(res.statusCode, 303, res.body);
  const id = String(res.headers.location).split('/').pop()!;
  const pub = await post(`/org/events/${id}/publish`, cookie);
  assert.equal(pub.statusCode, 303, pub.body);
  return id;
}

const CARD = (last4: string) => `411111111111${last4}`;

function buy(eventId: string, last4: string, channel: 'web' | 'partner'): Promise<Ticket> {
  return purchaseTicket({
    eventId, cardNumber: CARD(last4), channel,
    buyerEmail: channel === 'web' ? PARTICIPANT.email : 'parceiro@example.com',
    userId: channel === 'web' ? PARTICIPANT.id : null,
  });
}

/** Compra com atraso real do gateway (escala 1): fica pendente de forma determinística durante o teste. */
async function buyPending(eventId: string, last4: '0003' | '0004', channel: 'web' | 'partner'): Promise<Ticket> {
  const saved = config.gatewayDelayScale;
  config.gatewayDelayScale = 1;
  try { return await buy(eventId, last4, channel); } finally { config.gatewayDelayScale = saved; }
}

async function status(ticketId: string) {
  return (await getTicket(pool, ticketId))!.status;
}

/** Avança o gateway (escala de teste 0.01) até o ingresso sair de pending. */
async function settle(ticketId: string) {
  await waitFor(async () => { await processDueGatewayResponses(); return (await status(ticketId)) !== 'pending'; });
  return status(ticketId);
}

async function buyConfirmed(eventId: string, channel: 'web' | 'partner'): Promise<Ticket> {
  const t = await buy(eventId, '0001', channel);
  assert.equal(await settle(t.id), 'confirmed');
  return t;
}

async function checkin(eventId: string, code: string, cookie = cookieA) {
  return post(`/org/events/${eventId}/checkin`, cookie, { code });
}

function flash(body: string): string | undefined {
  return /<p class="message" id="flash">([^<]*)<\/p>/.exec(body)?.[1];
}

function metric(body: string, name: string): string | undefined {
  return new RegExp(`data-metric="${name}">([^<]*)<`).exec(body)?.[1];
}

async function panel(eventId: string) {
  const page = await get(`/org/events/${eventId}`, cookieA);
  assert.equal(page.statusCode, 200);
  const m = (n: string) => metric(page.body, n);
  return {
    confirmed: m('confirmed'), pending: m('pending'), checkins: m('checkins'),
    available: m('available'), revenue: m('revenue'), refunded: m('refunded'),
  };
}

// ---------- testes ----------
test('CF-13 / F06-C7: painel, check-in e cancelar aparecem na página de gestão de F02, após a edição', async () => {
  const id = await createPublished(cookieA, { name: 'Seções F06' });
  const page = await get(`/org/events/${id}`, cookieA);
  assert.equal(page.statusCode, 200);
  const iEdit = page.body.indexOf(`action="/org/events/${id}"`);
  const iPainel = page.body.indexOf('id="painel"');
  const iCheckin = page.body.indexOf('id="checkin"');
  const iCancel = page.body.indexOf('id="cancelar"');
  assert.ok(iEdit > 0 && iPainel > iEdit && iCheckin > iPainel && iCancel > iCheckin, 'ordem das seções');
  for (const label of ['Confirmados', 'Pendentes', 'Check-ins', 'Vagas disponíveis', 'Receita', 'Estornados']) {
    assert.match(page.body, new RegExp(`<th>${label}</th>`));
  }
  assert.match(page.body, new RegExp(`action="/org/events/${id}/checkin"`));
  assert.match(page.body, new RegExp(`action="/org/events/${id}/cancel"`));
  assert.match(page.body, /Cancelar evento — irreversível/);
  // seções registradas uma única vez
  assert.equal(page.body.split('id="painel"').length, 2);

  // rascunho: sem botão de cancelar
  const res = await post('/org/events', cookieA, evForm({ name: 'Rascunho F06' }));
  const draft = String(res.headers.location).split('/').pop()!;
  const draftPage = await get(`/org/events/${draft}`, cookieA);
  assert.doesNotMatch(draftPage.body, new RegExp(`action="/org/events/${draft}/cancel"`));
  const cancelDraft = await post(`/org/events/${draft}/cancel`, cookieA);
  assert.equal(cancelDraft.statusCode, 422);
  assert.match(cancelDraft.body, /Só eventos publicados podem ser cancelados/);
  assert.equal((await getEvent(pool, draft))?.status, 'draft');
});

test('F06-AC1 / CF-14: mensagens de check-in de R10 com ingressos da vitrine e da API', async () => {
  const e1 = await createPublished(cookieA, { name: 'Check-in E1', capacity: 3 });
  const c1 = await buyConfirmed(e1, 'web');           // vitrine, confirmado
  const c2 = await buyPending(e1, '0004', 'partner'); // API, pendente
  const e2 = await createPublished(cookieB, { name: 'Evento de B' });
  const c3 = await buyConfirmed(e2, 'partner');       // confirmado, mas de outro evento

  let r = await checkin(e1, `  ${c1.code.toLowerCase()} `);
  assert.equal(r.statusCode, 200);
  assert.equal(flash(r.body), 'Entrada liberada');
  assert.match(r.body, /id="painel"/); // volta para a página de gestão
  r = await checkin(e1, c1.code);
  assert.equal(flash(r.body), 'Ingresso já utilizado');
  r = await checkin(e1, c2.code);
  assert.equal(flash(r.body), 'Ingresso não confirmado');
  r = await checkin(e1, 'ZZZZZZZZ');
  assert.equal(flash(r.body), 'Ingresso inválido para este evento');
  r = await checkin(e1, '');
  assert.equal(flash(r.body), 'Ingresso inválido para este evento');
  r = await checkin(e1, c3.code);
  assert.equal(flash(r.body), 'Ingresso inválido para este evento');

  const t1 = await getTicket(pool, c1.id);
  assert.equal(t1?.checkedIn, true);
  assert.equal((await getTicket(pool, c2.id))?.checkedIn, false);
  assert.equal((await getTicket(pool, c3.id))?.checkedIn, false);

  // getTicket (lido também pela API de parceiros de F05) e o painel refletem o check-in
  const d = await getDashboard(pool, e1);
  assert.equal(d.checkins, 1);
  assert.equal(d.confirmed, 1);
  assert.equal(d.pending, 1);
  assert.equal(d.available, 1);
});

test('F06-AC1: precedência de R10 — inválido > evento cancelado > não confirmado > já utilizado', async () => {
  const e = await createPublished(cookieA, { name: 'Precedência', capacity: 5 });
  const used = await buyConfirmed(e, 'web');
  assert.equal(flash((await checkin(e, used.code)).body), 'Entrada liberada');
  const conf = await buyConfirmed(e, 'partner');
  const pend = await buyPending(e, '0003', 'web');
  const declined = await buy(e, '0002', 'partner');
  assert.equal(await settle(declined.id), 'declined');
  assert.equal(flash((await checkin(e, declined.code)).body), 'Ingresso não confirmado');
  const other = await buyConfirmed(await createPublished(cookieA, { name: 'Outro evento de A' }), 'web');

  assert.equal((await post(`/org/events/${e}/cancel`, cookieA)).statusCode, 303);
  // código de outro evento continua inválido mesmo com o evento cancelado (1ª condição)
  assert.equal(flash((await checkin(e, other.code)).body), 'Ingresso inválido para este evento');
  assert.equal(flash((await checkin(e, 'ZZZZZZZZ')).body), 'Ingresso inválido para este evento');
  // F06-C2: evento cancelado vence "não confirmado" e "já utilizado"
  for (const t of [conf, pend, declined, used]) {
    const r = await checkin(e, t.code);
    assert.equal(r.statusCode, 200);
    assert.equal(flash(r.body), 'Evento cancelado', `ingresso ${t.code}`);
  }
  assert.equal((await getTicket(pool, conf.id))?.checkedIn, false);
});

test('F06-AC1: check-ins simultâneos do mesmo código liberam a entrada uma única vez', async () => {
  const e = await createPublished(cookieA, { name: 'Catraca dupla' });
  const t = await buyConfirmed(e, 'web');
  const results = await Promise.all(Array.from({ length: 5 }, () => checkin(e, t.code)));
  const msgs = results.map((r) => flash(r.body));
  assert.equal(msgs.filter((m) => m === 'Entrada liberada').length, 1);
  assert.equal(msgs.filter((m) => m === 'Ingresso já utilizado').length, 4);
});

test('F06-AC2 / CF-15: cancelar evento estorna confirmados e cancela pendentes; resposta tardia do gateway não muda nada', async () => {
  const e3 = await createPublished(cookieA, { name: 'Cancelável', capacity: 5 });
  const t5 = await buyPending(e3, '0003', 'partner'); // pendente lento (aprovaria)
  const t6 = await buyConfirmed(e3, 'partner');
  const t7 = await buy(e3, '0002', 'web');
  assert.equal(await settle(t7.id), 'declined');

  const started = Date.now();
  const res = await post(`/org/events/${e3}/cancel`, cookieA);
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, `/org/events/${e3}`);
  // transições na mesma transação do cancelamento: muito antes dos 10 s
  assert.equal(await status(t6.id), 'refunded');
  assert.equal(await status(t5.id), 'cancelled');
  assert.equal(await status(t7.id), 'declined');
  assert.ok(Date.now() - started < 10_000);
  const ev = await getEvent(pool, e3);
  assert.equal(ev?.status, 'cancelled');
  assert.ok(ev?.cancelledAt instanceof Date);

  // a resposta do gateway de T5 "chega" depois do cancelamento: ignorada (F03 só altera pending)
  await pool.query(`UPDATE tickets SET gateway_respond_at = now() - interval '1 second' WHERE id = $1`, [t5.id]);
  await processDueGatewayResponses();
  assert.equal(await status(t5.id), 'cancelled');
  assert.equal(await status(t6.id), 'refunded');

  // painel do evento cancelado (F06-C5)
  assert.deepEqual(await panel(e3), {
    confirmed: '0', pending: '0', checkins: '0', available: '0', revenue: 'R$ 0,00', refunded: '1',
  });
});

test('F06-AC3 / CF-13: depois de cancelado, sem edição, publicação nem novo cancelamento; evento sai de venda', async () => {
  const id = await createPublished(cookieA, { name: 'Irreversível' });
  assert.equal((await post(`/org/events/${id}/cancel`, cookieA)).statusCode, 303);

  const page = await get(`/org/events/${id}`, cookieA);
  assert.equal(page.statusCode, 200);
  assert.doesNotMatch(page.body, new RegExp(`action="/org/events/${id}"`));
  assert.doesNotMatch(page.body, new RegExp(`action="/org/events/${id}/publish"`));
  assert.doesNotMatch(page.body, new RegExp(`action="/org/events/${id}/cancel"`));
  assert.match(page.body, /Evento cancelado em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
  assert.match(page.body, /id="painel"/);
  assert.match(page.body, /id="checkin"/);

  const edit = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Ressuscitado' }));
  assert.equal(edit.statusCode, 422);
  assert.equal((await post(`/org/events/${id}/publish`, cookieA)).statusCode, 422);
  const again = await post(`/org/events/${id}/cancel`, cookieA);
  assert.equal(again.statusCode, 422);
  assert.match(again.body, /Só eventos publicados podem ser cancelados/);

  const ev = await getEvent(pool, id);
  assert.equal(ev?.name, 'Irreversível');
  assert.equal(ev?.status, 'cancelled');
  assert.ok(!(await listPublishedEvents(pool)).some((e) => e.id === id));
  await assert.rejects(buy(id, '0001', 'partner'),
    (err: unknown) => err instanceof PurchaseError && err.code === 'event_not_available');
});

test('F06-AC4 / CF-16: painel conta vitrine e API; receita usa o preço gravado em cada compra (R$ 350,00)', async () => {
  const e1 = await createPublished(cookieA, { name: 'Painel', capacity: 2, price: '100,00' });
  assert.deepEqual(await panel(e1), {
    confirmed: '0', pending: '0', checkins: '0', available: '2', revenue: 'R$ 0,00', refunded: '0',
  });

  const c1 = await buyConfirmed(e1, 'web');                 // vitrine, R$ 100
  const declined = await buy(e1, '0002', 'partner');        // API, recusada
  assert.equal(await settle(declined.id), 'declined');
  await buyConfirmed(e1, 'partner');                        // API, R$ 100

  const edit = await post(`/org/events/${e1}`, cookieA, evForm({ name: 'Painel', capacity: 3, price: '150,00' }));
  assert.equal(edit.statusCode, 303, edit.body);
  const pend = await buyPending(e1, '0003', 'partner');     // R$ 150, ainda pendente
  assert.equal(pend.priceCents, 15000);
  assert.deepEqual(await panel(e1), {
    confirmed: '2', pending: '1', checkins: '0', available: '0', revenue: 'R$ 200,00', refunded: '0',
  });
  // a resposta do gateway chega: confirmado a R$ 150
  await pool.query(`UPDATE tickets SET gateway_respond_at = now() - interval '1 second' WHERE id = $1`, [pend.id]);
  assert.equal(await settle(pend.id), 'confirmed');

  assert.deepEqual(await panel(e1), {
    confirmed: '3', pending: '0', checkins: '0', available: '0', revenue: 'R$ 350,00', refunded: '0',
  });

  assert.equal(flash((await checkin(e1, c1.code)).body), 'Entrada liberada');
  const p = await panel(e1);
  assert.equal(p.checkins, '1');
  assert.equal(p.confirmed, '3'); // confirmados incluem os com check-in
  assert.equal(p.revenue, 'R$ 350,00');
});

test('F06-AC5 / CF-12: organizador B, participante e visitante não operam evento de A (R13)', async () => {
  const id = await createPublished(cookieA, { name: 'Segredo de A' });
  const t = await buyConfirmed(id, 'web');

  const page = await get(`/org/events/${id}`, cookieB);
  assert.equal(page.statusCode, 404);
  assert.doesNotMatch(page.body, /Segredo de A/);
  assert.doesNotMatch(page.body, /data-metric/);
  assert.ok(!page.body.includes(t.code));

  const ci = await checkin(id, t.code, cookieB);
  assert.equal(ci.statusCode, 404);
  assert.doesNotMatch(ci.body, /Segredo de A|Entrada liberada|data-metric/);
  assert.ok(!ci.body.includes(t.code));
  const cancel = await post(`/org/events/${id}/cancel`, cookieB);
  assert.equal(cancel.statusCode, 404);
  assert.doesNotMatch(cancel.body, /Segredo de A/);
  assert.equal((await getTicket(pool, t.id))?.checkedIn, false);
  assert.equal((await getEvent(pool, id))?.status, 'published');
  assert.equal(await status(t.id), 'confirmed');

  // evento inexistente também é 404
  assert.equal((await checkin('evt_inexistente', t.code)).statusCode, 404);
  assert.equal((await post('/org/events/evt_inexistente/cancel', cookieA)).statusCode, 404);

  // participante → 403; visitante → login
  for (const url of [`/org/events/${id}/checkin`, `/org/events/${id}/cancel`]) {
    const p = await post(url, cookieP, { code: t.code });
    assert.equal(p.statusCode, 403);
    const anon = await post(url, undefined, { code: t.code });
    assert.equal(anon.statusCode, 302);
    assert.match(String(anon.headers.location), /^\/login/);
  }
  assert.equal((await get(`/org/events/${id}`, cookieP)).statusCode, 403);
  assert.equal((await get(`/org/events/${id}`)).statusCode, 302);

  assert.equal((await getTicket(pool, t.id))?.checkedIn, false);
  assert.equal((await getEvent(pool, id))?.status, 'published');
});
