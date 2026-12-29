import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp, teardown, closePool, login, form, waitFor, ORG_A, PARTICIPANT } from './helpers.ts';
import { pool } from '../src/db.ts';
import { config } from '../src/config.ts';
import { formatInputDate } from '../src/lib.ts';
import { purchaseTicket } from '../src/features/sales/service.ts';
import { processDueGatewayResponses } from '../src/features/sales/worker.ts';

let app: FastifyInstance;
let cookieA: string;
let cookieP: string;

const DAY = 24 * 60 * 60 * 1000;
const FUT = formatInputDate(new Date(Date.now() + 30 * DAY));
const CARD = (last4: string) => `400000000000${last4}`;
const FORM_MARKER = 'name="cardNumber"';

before(async () => {
  app = await setupTestApp();
  assert.ok(config.gatewayDelayScale < 1, 'testes de F04 esperam escala de teste do gateway (GATEWAY_DELAY_SCALE=0.01)');
  cookieA = await login(app, ORG_A.email, ORG_A.password);
  cookieP = await login(app, PARTICIPANT.email, PARTICIPANT.password);
});
after(async () => { await teardown(app); await closePool(); });

async function post(url: string, cookie: string | undefined, data: Record<string, string | number> = {}) {
  const f = form(data);
  return app.inject({ method: 'POST', url, payload: f.payload, headers: { ...f.headers, ...(cookie ? { cookie } : {}) } });
}

async function get(url: string, cookie?: string) {
  return app.inject({ url, headers: cookie ? { cookie } : {} });
}

let seq = 0;
/** Cria evento pelas rotas de F02 (rascunho) e opcionalmente publica. */
async function createEvent(opts: { capacity?: number; price?: string; publish?: boolean } = {}) {
  const name = `Show F04 ${++seq} ${Date.now()}`;
  const res = await post('/org/events', cookieA, {
    name, startsAt: FUT, venue: 'Porão', capacity: opts.capacity ?? 10, price: opts.price ?? '150,00',
  });
  assert.equal(res.statusCode, 303, res.body);
  const id = String(res.headers.location).split('/').pop()!;
  if (opts.publish ?? true) {
    const pub = await post(`/org/events/${id}/publish`, cookieA);
    assert.ok(pub.statusCode < 400, `publicar falhou: ${pub.statusCode}`);
  }
  return { id, name };
}

async function signup(email: string): Promise<string> {
  const res = await post('/signup', undefined, { name: 'Nova Pessoa', email, password: 'segredo123' });
  assert.equal(res.statusCode, 303, res.body);
  return String(res.headers['set-cookie'] ?? '').split(';')[0]!;
}

function ticketRows(body: string) {
  const rows: { code: string; status: string }[] = [];
  const re = /data-ticket-code="([^"]+)"[\s\S]*?data-status="([^"]+)"/g;
  for (let m; (m = re.exec(body));) rows.push({ code: m[1]!, status: m[2]! });
  return rows;
}

async function myTickets(cookie: string) {
  const res = await get('/me/tickets', cookie);
  assert.equal(res.statusCode, 200);
  return { body: res.body, rows: ticketRows(res.body) };
}

/** Faz o gateway andar até a condição valer. */
async function gatewayUntil(cond: () => Promise<boolean>) {
  await waitFor(async () => { await processDueGatewayResponses(); return cond(); }, 5000);
}

test('F04-AC1 / CF-05: vitrine lista só publicados e não cancelados; rascunho entra depois de publicado', async () => {
  const ev = await createEvent({ publish: false, price: '1.234,50' });
  let home = await get('/');
  assert.equal(home.statusCode, 200);
  assert.ok(!home.body.includes(ev.name), 'rascunho não pode aparecer na vitrine');
  assert.equal((await get(`/events/${ev.id}`)).statusCode, 404);

  const pub = await post(`/org/events/${ev.id}/publish`, cookieA);
  assert.ok(pub.statusCode < 400);
  home = await get('/');
  assert.ok(home.body.includes(ev.name), 'publicado deve aparecer');
  assert.ok(home.body.includes('R$ 1.234,50'));
  assert.ok(home.body.includes(`href="/events/${ev.id}"`));

  // Cancelado sai da vitrine e a página vira 404 (F06 é paralela: status alterado direto no banco).
  await pool.query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [ev.id]);
  home = await get('/');
  assert.ok(!home.body.includes(ev.name), 'cancelado não pode aparecer');
  assert.equal((await get(`/events/${ev.id}`)).statusCode, 404);
});

test('F04-AC1: vitrine vazia mostra "Nenhum evento à venda"', async () => {
  await pool.query(`UPDATE events SET status = 'cancelled' WHERE status = 'published'`);
  const home = await get('/');
  assert.ok(home.body.includes('Nenhum evento à venda'));
});

test('F04-AC2: visitante vê "Entre para comprar" e o POST leva ao login; organizador não compra', async () => {
  const ev = await createEvent();
  const page = await get(`/events/${ev.id}`);
  assert.equal(page.statusCode, 200);
  assert.ok(page.body.includes('Entre para comprar'));
  assert.ok(page.body.includes(`/login?next=${encodeURIComponent(`/events/${ev.id}`)}`));
  assert.ok(!page.body.includes(FORM_MARKER));

  const anon = await post(`/events/${ev.id}/purchase`, undefined, { cardNumber: CARD('0001') });
  assert.equal(anon.statusCode, 302);
  assert.match(String(anon.headers.location), /^\/login/);

  const orgPage = await get(`/events/${ev.id}`, cookieA);
  assert.ok(orgPage.body.includes('Compras são feitas por contas de participante'));
  assert.ok(!orgPage.body.includes(FORM_MARKER));
  const org = await post(`/events/${ev.id}/purchase`, cookieA, { cardNumber: CARD('0001') });
  assert.equal(org.statusCode, 403);
  assert.equal((await get('/me/tickets', cookieA)).statusCode, 403);
  const anonTickets = await get('/me/tickets');
  assert.equal(anonTickets.statusCode, 302);
  assert.match(String(anonTickets.headers.location), /^\/login/);

  const r = await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1`, [ev.id]);
  assert.equal(r.rows[0].n, 0);
});

test('F04-AC2 / F04-AC3 / CF-04 / CF-06: participante recém-cadastrado compra; pendente → confirmado em Meus ingressos, só dele', async () => {
  const ev = await createEvent();
  const cookieN = await signup(`novo.${Date.now()}@example.com`);
  const empty = await myTickets(cookieN);
  assert.ok(empty.body.includes('Você ainda não tem ingressos'));

  const page = await get(`/events/${ev.id}`, cookieN);
  assert.ok(page.body.includes(FORM_MARKER), 'participante vê o formulário de compra');

  const started = Date.now();
  const buy = await post(`/events/${ev.id}/purchase`, cookieN, { cardNumber: '4000 0000 0000 0001' });
  assert.ok(Date.now() - started < 1000, 'compra não espera o gateway');
  assert.equal(buy.statusCode, 303);
  assert.equal(buy.headers.location, '/me/tickets');

  const mine = await myTickets(cookieN);
  assert.equal(mine.rows.length, 1);
  const code = mine.rows[0]!.code;
  assert.match(code, /^[A-Z2-9]{8}$/);
  assert.equal(mine.rows[0]!.status, 'pending');
  assert.ok(mine.body.includes(ev.name));
  assert.ok(mine.body.includes('>pendente<'));

  // Outro participante não vê o ingresso.
  assert.ok(!(await myTickets(cookieP)).body.includes(code));

  // Recarregar basta para ver o status novo.
  await gatewayUntil(async () => (await myTickets(cookieN)).rows[0]?.status === 'confirmed');
  const final = await myTickets(cookieN);
  assert.ok(final.body.includes(">confirmado<"));
  assert.equal(final.rows[0]!.code, code);
});

test('F04-AC3: rótulos em português para todos os status e check-in realizado', async () => {
  const ev = await createEvent();
  const statuses = ['pending', 'confirmed', 'declined', 'cancelled', 'refunded'] as const;
  const labels = { pending: 'pendente', confirmed: 'confirmado', declined: 'recusado', cancelled: 'cancelado', refunded: 'estornado' };
  const cookieN = await signup(`rotulos.${Date.now()}@example.com`);
  const user = (await pool.query(`SELECT id, email FROM users WHERE email LIKE 'rotulos.%'`)).rows[0];
  const codes: Record<string, string> = {};
  for (const s of statuses) {
    const t = await purchaseTicket({ eventId: ev.id, buyerEmail: user.email, cardNumber: CARD('0003'), channel: 'web', userId: user.id });
    await pool.query(`UPDATE tickets SET status = $2 WHERE id = $1`, [t.id, s]);
    codes[s] = t.code;
  }
  await pool.query(`UPDATE tickets SET checked_in_at = now() WHERE code = $1`, [codes.confirmed]);
  const mine = await myTickets(cookieN);
  assert.equal(mine.rows.length, 5);
  for (const s of statuses) {
    const row = mine.rows.find((r) => r.code === codes[s]);
    assert.equal(row?.status, s);
    assert.match(mine.body, new RegExp(`data-status="${s}">${labels[s]}<`));
  }
  assert.ok(mine.body.includes('check-in realizado'));
});

test('F04-AC4 / CF-07: sem vaga (pendente conta) exibe "Ingressos esgotados" no lugar da compra e na tentativa', async () => {
  const ev = await createEvent({ capacity: 1 });
  // Compra de parceiro com cartão lento (0004) em escala real: fica pendente durante o teste.
  const saved = config.gatewayDelayScale;
  config.gatewayDelayScale = 1;
  try {
    await purchaseTicket({ eventId: ev.id, buyerEmail: 'parceiro@example.com', cardNumber: CARD('0004'), channel: 'partner' });
  } finally {
    config.gatewayDelayScale = saved;
  }
  const cookieN = await signup(`esgotado.${Date.now()}@example.com`);
  const page = await get(`/events/${ev.id}`, cookieN);
  assert.equal(page.statusCode, 200);
  assert.ok(page.body.includes('Ingressos esgotados'));
  assert.ok(!page.body.includes(FORM_MARKER));
  assert.ok((await get('/')).body.includes('Ingressos esgotados'));
  assert.ok((await get(`/events/${ev.id}`)).body.includes('Ingressos esgotados'), 'visitante também vê esgotado');

  const attempt = await post(`/events/${ev.id}/purchase`, cookieN, { cardNumber: CARD('0001') });
  assert.equal(attempt.statusCode, 409);
  assert.ok(attempt.body.includes('Ingressos esgotados'));
  assert.equal((await myTickets(cookieN)).rows.length, 0);
});

test('CF-07: recusa do gateway devolve a vaga e a compra reaparece na página do evento', async () => {
  const ev = await createEvent({ capacity: 1 });
  const cookieN = await signup(`recusa.${Date.now()}@example.com`);
  const buy = await post(`/events/${ev.id}/purchase`, cookieN, { cardNumber: CARD('0002') });
  assert.equal(buy.statusCode, 303);

  const during = await get(`/events/${ev.id}`, cookieN);
  assert.ok(during.body.includes('Ingressos esgotados'));
  assert.ok(!during.body.includes(FORM_MARKER));

  await gatewayUntil(async () => (await myTickets(cookieN)).rows[0]?.status === 'declined');
  assert.ok((await myTickets(cookieN)).body.includes('>recusado<'));
  const afterPage = await get(`/events/${ev.id}`, cookieN);
  assert.ok(!afterPage.body.includes('Ingressos esgotados'));
  assert.ok(afterPage.body.includes(FORM_MARKER));
});

test('F04-AC5: cartão inválido mostra erro (422) e não cria ingresso', async () => {
  const ev = await createEvent();
  const cookieN = await signup(`invalido.${Date.now()}@example.com`);
  for (const cardNumber of ['123', '4000-0000-0000-0001', '40000000000000011', '', 'abcdabcdabcdabcd']) {
    const res = await post(`/events/${ev.id}/purchase`, cookieN, { cardNumber });
    assert.equal(res.statusCode, 422, `cartão ${JSON.stringify(cardNumber)}`);
    assert.ok(res.body.includes('Número de cartão inválido: informe 16 dígitos'));
  }
  assert.equal((await myTickets(cookieN)).rows.length, 0);
  const r = await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1`, [ev.id]);
  assert.equal(r.rows[0].n, 0);
});

test('F04-AC5: evento rascunho, inexistente ou cancelado → 404 na página e na compra', async () => {
  const draft = await createEvent({ publish: false });
  assert.equal((await get(`/events/${draft.id}`)).statusCode, 404);
  const missing = await get('/events/evt_inexistente');
  assert.equal(missing.statusCode, 404);
  assert.ok(missing.body.includes('Evento não encontrado'));
  assert.equal((await post(`/events/${draft.id}/purchase`, cookieP, { cardNumber: CARD('0001') })).statusCode, 404);
  assert.equal((await post('/events/evt_inexistente/purchase', cookieP, { cardNumber: CARD('0001') })).statusCode, 404);
  const r = await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE event_id = $1`, [draft.id]);
  assert.equal(r.rows[0].n, 0);
});
