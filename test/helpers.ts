import type { FastifyInstance } from 'fastify';
import { migrate, pool } from '../src/db.ts';
import { seed, SEED_USERS } from '../src/seed.ts';
import { buildApp } from '../src/server.ts';

export const ORG_A = SEED_USERS[0];
export const ORG_B = SEED_USERS[1];
export const PARTICIPANT = SEED_USERS[2];

/** Banco limpo + seed + app novo. Chame em before() de cada arquivo de teste. */
export async function setupTestApp(): Promise<FastifyInstance> {
  await migrate();
  await pool.query('TRUNCATE tickets, events, sessions, users CASCADE');
  await seed();
  const app = await buildApp();
  await app.ready();
  return app;
}

export async function teardown(app: FastifyInstance) {
  await app.close();
}

/** Encerra o pool ao final do processo de teste. Chame em after() do último uso. */
export async function closePool() {
  await pool.end();
}

/** Faz login pelo formulário e devolve o header Cookie pronto para inject(). */
export async function login(app: FastifyInstance, email: string, password: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/login', payload: { email, password } });
  if (res.statusCode !== 303) throw new Error(`login falhou para ${email}: ${res.statusCode}`);
  const setCookie = String(res.headers['set-cookie'] ?? '');
  return setCookie.split(';')[0]!;
}

export function form(data: Record<string, string | number>) {
  return {
    payload: new URLSearchParams(Object.entries(data).map(([k, v]) => [k, String(v)])).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Espera até cond() ser verdadeira ou estourar o tempo. */
export async function waitFor(cond: () => Promise<boolean>, timeoutMs = 5000, stepMs = 25) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(stepMs);
  }
  throw new Error('waitFor: tempo esgotado');
}
