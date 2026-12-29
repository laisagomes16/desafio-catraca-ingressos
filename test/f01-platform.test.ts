import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { setupTestApp, teardown, closePool, login, form, ORG_A, ORG_B, PARTICIPANT } from './helpers.ts';
import { seed } from '../src/seed.ts';
import { pool } from '../src/db.ts';
import { formatApiDate, formatBRL, parseBRLToCents, parseLocalDateTime, newTicketCode, newId } from '../src/lib.ts';

let app: FastifyInstance;
before(async () => { app = await setupTestApp(); });
after(async () => { await teardown(app); await closePool(); });

test('F01-AC1: health e vitrine respondem', async () => {
  assert.equal((await app.inject({ url: '/health' })).statusCode, 200);
  assert.equal((await app.inject({ url: '/' })).statusCode, 200);
});

test('F01-AC2: seed é idempotente', async () => {
  await seed();
  await seed();
  const r = await pool.query(`SELECT count(*)::int AS n FROM users WHERE email = ANY($1)`,
    [[ORG_A.email, ORG_B.email, PARTICIPANT.email]]);
  assert.equal(r.rows[0].n, 3);
});

test('F01-AC6: contas da seed entram', async () => {
  for (const u of [ORG_A, ORG_B, PARTICIPANT]) {
    const cookie = await login(app, u.email, u.password);
    assert.match(cookie, /^catraca_sid=/);
  }
  const bad = await app.inject({ method: 'POST', url: '/login', ...form({ email: ORG_A.email, password: 'errada' }) });
  assert.equal(bad.statusCode, 401);
});

test('F01-AC5: cadastro, login, logout; e-mail duplicado rejeitado', async () => {
  const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana', email: 'ana@example.com', password: 'segredo1' }) });
  assert.equal(res.statusCode, 303);
  const cookie = String(res.headers['set-cookie']).split(';')[0]!;
  const home = await app.inject({ url: '/', headers: { cookie } });
  assert.match(home.body, /Ana/);
  assert.match(home.body, /Meus ingressos/);

  const dup = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana 2', email: 'ANA@example.com', password: 'segredo1' }) });
  assert.equal(dup.statusCode, 409);

  const out = await app.inject({ method: 'POST', url: '/logout', headers: { cookie } });
  assert.equal(out.statusCode, 303);
  const after = await app.inject({ url: '/', headers: { cookie } });
  assert.doesNotMatch(after.body, /Meus ingressos/);

  const again = await login(app, 'ana@example.com', 'segredo1');
  assert.ok(again);
});

test('F01-AC5: cadastro valida campos', async () => {
  const r1 = await app.inject({ method: 'POST', url: '/signup', ...form({ name: '', email: 'x@example.com', password: 'segredo1' }) });
  assert.equal(r1.statusCode, 422);
  const r2 = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'X', email: 'nao-email', password: 'segredo1' }) });
  assert.equal(r2.statusCode, 422);
});

test('F01-AC7: visitante e participante não acessam /org (R13)', async () => {
  const visitor = await app.inject({ url: '/org' });
  assert.equal(visitor.statusCode, 302);
  assert.match(String(visitor.headers.location), /^\/login/);
  const visitorSub = await app.inject({ url: '/org/events/evt_qualquer' });
  assert.equal(visitorSub.statusCode, 302);

  const cookie = await login(app, PARTICIPANT.email, PARTICIPANT.password);
  const part = await app.inject({ url: '/org', headers: { cookie } });
  assert.equal(part.statusCode, 403);
  const partPost = await app.inject({ method: 'POST', url: '/org/events', headers: { cookie } });
  assert.equal(partPost.statusCode, 403);
});

test('utilitários: dinheiro, datas, IDs e códigos', () => {
  assert.equal(formatBRL(35000), 'R$ 350,00');
  assert.equal(formatBRL(0), 'R$ 0,00');
  assert.equal(formatBRL(123456), 'R$ 1.234,56');
  assert.equal(parseBRLToCents('150,00'), 15000);
  assert.equal(parseBRLToCents('150.5'), 15050);
  assert.equal(parseBRLToCents('R$ 1.500,00'), 150000);
  assert.equal(parseBRLToCents('abc'), null);
  const d = parseLocalDateTime('2026-12-05T21:00')!;
  assert.equal(formatApiDate(d), '2026-12-05T21:00:00-03:00');
  assert.match(newId('evt'), /^evt_[a-z0-9]{10}$/);
  assert.match(newTicketCode(), /^[A-Z2-9]{8}$/);
});
