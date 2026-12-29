import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp, teardown, closePool, login, form, sleep, ORG_A, ORG_B, PARTICIPANT } from './helpers.ts';
import { pool, type Queryable } from '../src/db.ts';
import { formatInputDate, newId, newTicketCode } from '../src/lib.ts';
import {
  getEvent, getOwnedEvent, listOrganizerEvents, listPublishedEvents, mapEvent,
} from '../src/features/events/repo.ts';
import { parseEventForm, registerManagementSection } from '../src/features/events/management.ts';
import { html } from '../src/html.ts';

let app: FastifyInstance;
let cookieA: string;
let cookieB: string;
let cookieP: string;

const DAY = 24 * 60 * 60 * 1000;
const FUT = formatInputDate(new Date(Date.now() + 30 * DAY));
const FUT2 = formatInputDate(new Date(Date.now() + 60 * DAY));
const PAST = formatInputDate(new Date(Date.now() - DAY));

before(async () => {
  app = await setupTestApp();
  cookieA = await login(app, ORG_A.email, ORG_A.password);
  cookieB = await login(app, ORG_B.email, ORG_B.password);
  cookieP = await login(app, PARTICIPANT.email, PARTICIPANT.password);
});
after(async () => { await teardown(app); await closePool(); });

function evForm(over: Record<string, string | number> = {}) {
  return { name: 'Show', startsAt: FUT, venue: 'Porão', capacity: 10, price: '100,00', ...over };
}

async function post(url: string, cookie: string, data: Record<string, string | number> = {}) {
  return app.inject({ method: 'POST', url, ...form(data), headers: { ...form(data).headers, cookie } });
}

async function get(url: string, cookie?: string) {
  return app.inject({ url, headers: cookie ? { cookie } : {} });
}

async function createEvent(cookie: string, over: Record<string, string | number> = {}): Promise<string> {
  const res = await post('/org/events', cookie, evForm(over));
  assert.equal(res.statusCode, 303, res.body);
  const loc = String(res.headers.location);
  assert.match(loc, /^\/org\/events\/evt_[a-z0-9]{10}$/);
  return loc.split('/').pop()!;
}

async function insertTicket(eventId: string, status: string, priceCents: number, db: Queryable = pool) {
  await db.query(
    `INSERT INTO tickets (id, event_id, user_id, buyer_email, code, status, price_cents, channel, card_last4)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'web', '0001')`,
    [newId('tkt'), eventId, PARTICIPANT.id, PARTICIPANT.email, newTicketCode(), status, priceCents]);
}

async function countEvents(): Promise<number> {
  const r = await pool.query('SELECT count(*)::int AS n FROM events');
  return r.rows[0].n;
}

test('F02-AC1: organizador cria evento válido; nasce na própria página de gestão', async () => {
  const id = await createEvent(cookieA, { name: 'E1', capacity: 2 });
  const page = await get(`/org/events/${id}`, cookieA);
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /<h1>E1<\/h1>/);
  assert.match(page.body, /rascunho/);
  assert.match(page.body, /R\$ 100,00/);
  assert.match(page.body, /Porão/);
  const ev = await getEvent(pool, id);
  assert.equal(ev?.organizerId, ORG_A.id);
  assert.equal(ev?.capacity, 2);
  assert.equal(ev?.priceCents, 10000);
  assert.equal(formatInputDate(ev!.startsAt), FUT);
});

test('F02-AC1: valores inválidos são rejeitados com 422 e nenhum evento é criado (R01)', async () => {
  const before = await countEvents();
  const invalid: Record<string, string | number>[] = [
    { capacity: 0 }, { capacity: '1.5' }, { capacity: -1 }, { capacity: 'abc' }, { capacity: '' },
    { price: 0 }, { price: '0,00' }, { price: 'abc' }, { price: '' },
    { name: '' }, { name: '   ' }, { venue: '' }, { startsAt: '' }, { startsAt: 'amanhã' },
  ];
  for (const over of invalid) {
    const res = await post('/org/events', cookieA, evForm({ name: 'Inválido', ...over }));
    assert.equal(res.statusCode, 422, JSON.stringify(over));
    assert.match(res.body, /class="error"/, JSON.stringify(over));
  }
  assert.equal(await countEvents(), before);
  const list = await get('/org', cookieA);
  assert.doesNotMatch(list.body, /Inválido/);
});

test('F02-AC1: parseEventForm aceita formatos de preço e rejeita inválidos', () => {
  const now = new Date('2026-01-01T00:00:00-03:00');
  const ok = parseEventForm({ name: ' A ', startsAt: '2026-02-01T21:00', venue: ' V ', capacity: '5', price: '1.500,50' }, now);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.values.name, 'A');
    assert.equal(ok.values.venue, 'V');
    assert.equal(ok.values.capacity, 5);
    assert.equal(ok.values.priceCents, 150050);
    assert.equal(ok.values.startsAt.toISOString(), '2026-02-02T00:00:00.000Z');
  }
  assert.equal(parseEventForm({ name: 'A', startsAt: '2026-02-01T21:00', venue: 'V', capacity: '2.0', price: '10' }, now).ok, false);
  assert.equal(parseEventForm({ name: 'A', startsAt: '2026-02-01T21:00', venue: 'V', capacity: '2', price: '-1' }, now).ok, false);
  assert.equal(parseEventForm({}, now).ok, false);
});

test('F02-AC2: data de início no passado é rejeitada ao criar e ao editar (R01)', async () => {
  const before = await countEvents();
  const res = await post('/org/events', cookieA, evForm({ name: 'Passado', startsAt: PAST }));
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /A data de início precisa estar no futuro/);
  assert.equal(await countEvents(), before);

  const id = await createEvent(cookieA, { name: 'Futuro' });
  const edit = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Futuro', startsAt: PAST }));
  assert.equal(edit.statusCode, 422);
  assert.match(edit.body, /A data de início precisa estar no futuro/);
  const ev = await getEvent(pool, id);
  assert.equal(formatInputDate(ev!.startsAt), FUT);
});

test('F02-AC3: evento nasce rascunho; publicar muda para publicado (R02)', async () => {
  const id = await createEvent(cookieA, { name: 'Publicável' });
  assert.equal((await getEvent(pool, id))?.status, 'draft');
  assert.ok(!(await listPublishedEvents(pool)).some((e) => e.id === id));

  const pub = await post(`/org/events/${id}/publish`, cookieA);
  assert.equal(pub.statusCode, 303);
  assert.equal(pub.headers.location, `/org/events/${id}`);
  const page = await get(`/org/events/${id}`, cookieA);
  assert.match(page.body, /publicado/);
  assert.doesNotMatch(page.body, new RegExp(`action="/org/events/${id}/publish"`));
  const ev = await getEvent(pool, id);
  assert.equal(ev?.status, 'published');
  assert.ok(ev?.publishedAt instanceof Date);
  assert.ok((await listPublishedEvents(pool)).some((e) => e.id === id));

  const again = await post(`/org/events/${id}/publish`, cookieA);
  assert.equal(again.statusCode, 422);
  assert.match(again.body, /Só eventos em rascunho podem ser publicados/);
});

test('F02-AC4: página de gestão própria com edição e publicação (R04)', async () => {
  const id = await createEvent(cookieA, { name: 'Gestão' });
  const page = await get(`/org/events/${id}`, cookieA);
  assert.equal(page.statusCode, 200);
  assert.match(page.body, new RegExp(`action="/org/events/${id}"`));
  assert.match(page.body, new RegExp(`action="/org/events/${id}/publish"`));
  assert.match(page.body, new RegExp(`value="${FUT}"`));

  const edit = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Gestão 2', startsAt: FUT2, venue: 'Galpão', capacity: 50, price: '35,90' }));
  assert.equal(edit.statusCode, 303);
  const after = await get(`/org/events/${id}`, cookieA);
  assert.match(after.body, /<h1>Gestão 2<\/h1>/);
  assert.match(after.body, /Galpão/);
  assert.match(after.body, /R\$ 35,90/);
  assert.match(after.body, new RegExp(`value="${FUT2}"`));
  const r = await pool.query('SELECT updated_at > created_at AS touched FROM events WHERE id = $1', [id]);
  assert.equal(r.rows[0].touched, true);
});

test('F02-AC4: seções registradas aparecem na página de gestão, em ordem', async () => {
  registerManagementSection(async (e) => html`<section id="sec-1">primeira ${e.name}</section>`);
  registerManagementSection(async () => html`<section id="sec-2">segunda</section>`);
  const id = await createEvent(cookieA, { name: 'Seções' });
  const page = await get(`/org/events/${id}`, cookieA);
  const i1 = page.body.indexOf('primeira Seções');
  const i2 = page.body.indexOf('id="sec-2"');
  const iForm = page.body.indexOf(`action="/org/events/${id}"`);
  assert.ok(i1 > 0 && i2 > i1 && iForm < i1);
});

test('F02-AC5: reduzir lotação abaixo das vagas ocupadas é rejeitado; aumentar é aceito (R03, R05)', async () => {
  const id = await createEvent(cookieA, { name: 'Lotação', capacity: 5 });
  await post(`/org/events/${id}/publish`, cookieA);
  await insertTicket(id, 'pending', 10000);
  await insertTicket(id, 'confirmed', 10000);
  await insertTicket(id, 'confirmed', 10000);
  await insertTicket(id, 'declined', 10000);   // não ocupa
  await insertTicket(id, 'cancelled', 10000);  // não ocupa

  const down = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Lotação', capacity: 2 }));
  assert.equal(down.statusCode, 422);
  assert.match(down.body, /A lotação não pode ser menor que as vagas ocupadas \(3\)/);
  assert.equal((await getEvent(pool, id))?.capacity, 5);

  const equal = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Lotação', capacity: 3 }));
  assert.equal(equal.statusCode, 303);
  assert.equal((await getEvent(pool, id))?.capacity, 3);

  const up = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Lotação', capacity: 8 }));
  assert.equal(up.statusCode, 303);
  assert.equal((await getEvent(pool, id))?.capacity, 8);
});

test('F02-AC5: edição espera o lock da linha do evento (FOR UPDATE) e conta vagas dentro dele (R07)', async () => {
  const id = await createEvent(cookieA, { name: 'Lock', capacity: 5 });
  await insertTicket(id, 'pending', 10000);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM events WHERE id = $1 FOR UPDATE', [id]);
    let settled = false;
    const pending = post(`/org/events/${id}`, cookieA, evForm({ name: 'Lock', capacity: 1 })).then((r) => { settled = true; return r; });
    await sleep(300);
    assert.equal(settled, false, 'a edição deveria aguardar o lock');
    await insertTicket(id, 'pending', 10000, client); // "compra" concorrente dentro do lock
    await client.query('COMMIT');
    const res = await pending;
    assert.equal(res.statusCode, 422);
    assert.match(res.body, /vagas ocupadas \(2\)/);
  } finally {
    client.release();
  }
  assert.equal((await getEvent(pool, id))?.capacity, 5);
});

test('F02-AC6: mudar o preço não altera o preço de ingressos já comprados (R03)', async () => {
  const id = await createEvent(cookieA, { name: 'Preço', price: '100,00' });
  await post(`/org/events/${id}/publish`, cookieA);
  await insertTicket(id, 'confirmed', 10000);
  await insertTicket(id, 'pending', 10000);
  const res = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Preço', price: '250,00' }));
  assert.equal(res.statusCode, 303);
  assert.equal((await getEvent(pool, id))?.priceCents, 25000);
  const t = await pool.query('SELECT price_cents FROM tickets WHERE event_id = $1', [id]);
  assert.equal(t.rows.length, 2);
  for (const row of t.rows) assert.equal(row.price_cents, 10000);
});

test('F02-AC7: /org lista só eventos do organizador; evento de outro responde 404 sem dados (R13)', async () => {
  const id = await createEvent(cookieA, { name: 'SegredoDeA', venue: 'LocalSecretoA' });
  const idB = await createEvent(cookieB, { name: 'EventoDeB' });

  const listA = await get('/org', cookieA);
  assert.match(listA.body, /SegredoDeA/);
  assert.doesNotMatch(listA.body, /EventoDeB/);
  const listB = await get('/org', cookieB);
  assert.match(listB.body, /EventoDeB/);
  assert.doesNotMatch(listB.body, /SegredoDeA/);

  const page = await get(`/org/events/${id}`, cookieB);
  assert.equal(page.statusCode, 404);
  assert.match(page.body, /Evento não encontrado/);
  assert.doesNotMatch(page.body, /SegredoDeA|LocalSecretoA/);

  const edit = await post(`/org/events/${id}`, cookieB, evForm({ name: 'Hackeado', capacity: 1 }));
  assert.equal(edit.statusCode, 404);
  assert.doesNotMatch(edit.body, /SegredoDeA|LocalSecretoA/);
  const pub = await post(`/org/events/${id}/publish`, cookieB);
  assert.equal(pub.statusCode, 404);
  assert.doesNotMatch(pub.body, /SegredoDeA|LocalSecretoA/);

  const ev = await getEvent(pool, id);
  assert.equal(ev?.name, 'SegredoDeA');
  assert.equal(ev?.status, 'draft');

  const missing = await get('/org/events/evt_naoexiste', cookieA);
  assert.equal(missing.statusCode, 404);
  assert.match(missing.body, /Evento não encontrado/);

  assert.equal(await getOwnedEvent(pool, ORG_B.id, id), null);
  assert.equal((await getOwnedEvent(pool, ORG_A.id, id))?.id, id);
  const ownedB = await listOrganizerEvents(pool, ORG_B.id);
  assert.ok(ownedB.some((e) => e.id === idB));
  assert.ok(ownedB.every((e) => e.organizerId === ORG_B.id));
});

test('F02-AC8: evento cancelado não pode ser editado nem republicado (R11)', async () => {
  const id = await createEvent(cookieA, { name: 'Cancelado' });
  await post(`/org/events/${id}/publish`, cookieA);
  await pool.query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);

  const page = await get(`/org/events/${id}`, cookieA);
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /cancelado/);
  assert.doesNotMatch(page.body, new RegExp(`action="/org/events/${id}"`));
  assert.doesNotMatch(page.body, new RegExp(`action="/org/events/${id}/publish"`));

  const edit = await post(`/org/events/${id}`, cookieA, evForm({ name: 'Ressuscitado' }));
  assert.equal(edit.statusCode, 422);
  assert.match(edit.body, /Evento cancelado não pode ser editado/);
  const pub = await post(`/org/events/${id}/publish`, cookieA);
  assert.equal(pub.statusCode, 422);

  const ev = await getEvent(pool, id);
  assert.equal(ev?.name, 'Cancelado');
  assert.equal(ev?.status, 'cancelled');
  assert.ok(ev?.cancelledAt instanceof Date);
  assert.ok(!(await listPublishedEvents(pool)).some((e) => e.id === id));
});

test('F02 repo: mapEvent e listPublishedEvents em ordem de início', async () => {
  const later = await createEvent(cookieA, { name: 'Depois', startsAt: FUT2 });
  const sooner = await createEvent(cookieA, { name: 'Antes', startsAt: FUT });
  await post(`/org/events/${later}/publish`, cookieA);
  await post(`/org/events/${sooner}/publish`, cookieA);
  const ids = (await listPublishedEvents(pool)).map((e) => e.id);
  assert.ok(ids.indexOf(sooner) < ids.indexOf(later));
  const row = (await pool.query('SELECT * FROM events WHERE id = $1', [sooner])).rows[0];
  const e = mapEvent(row);
  assert.equal(e.organizerId, ORG_A.id);
  assert.equal(e.priceCents, 10000);
  assert.ok(e.createdAt instanceof Date);
  assert.equal(e.cancelledAt, null);
});

test('CF-01: organizador entra pela tela de F01 e cria evento em /org; participante e visitante não acessam (R13)', async () => {
  const res = await app.inject({ method: 'POST', url: '/login', ...form({ email: ORG_A.email, password: ORG_A.password }) });
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/org');
  const cookie = String(res.headers['set-cookie']).split(';')[0]!;
  const org = await get('/org', cookie);
  assert.equal(org.statusCode, 200);
  assert.match(org.body, /href="\/org\/events\/new"/);
  const newPage = await get('/org/events/new', cookie);
  assert.equal(newPage.statusCode, 200);
  assert.match(newPage.body, /action="\/org\/events"/);
  const id = await createEvent(cookie, { name: 'CF01' });
  assert.match((await get('/org', cookie)).body, new RegExp(`href="/org/events/${id}"`));

  const part = await get('/org/events/new', cookieP);
  assert.equal(part.statusCode, 403);
  const partCreate = await post('/org/events', cookieP, evForm({ name: 'DoParticipante' }));
  assert.equal(partCreate.statusCode, 403);
  const visitor = await get('/org/events/new');
  assert.equal(visitor.statusCode, 302);
  assert.match(String(visitor.headers.location), /^\/login/);
  const r = await pool.query(`SELECT count(*)::int AS n FROM events WHERE name = 'DoParticipante'`);
  assert.equal(r.rows[0].n, 0);
});

test('F02-AC4: com mensagem (flash ou erro) a página de gestão volta ao topo; sem mensagem, não', async () => {
  const id = await createEvent(cookieA, { capacity: 2 });
  const plain = await get(`/org/events/${id}`, cookieA);
  assert.doesNotMatch(plain.body, /window\.scrollTo\(0,0\)/);
  const err = await post(`/org/events/${id}`, cookieA, evForm({ startsAt: PAST }));
  assert.equal(err.statusCode, 422);
  assert.match(err.body, /class="error"/);
  assert.match(err.body, /window\.scrollTo\(0,0\)/);
});
