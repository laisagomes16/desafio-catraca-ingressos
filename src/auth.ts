import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { pool } from './db.ts';
import { html, sendPage } from './html.ts';
import { EMAIL_RE, newId, newSessionToken } from './lib.ts';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export type Role = 'participant' | 'organizer';
export interface SessionUser { id: string; name: string; email: string; role: Role }

declare module 'fastify' {
  interface FastifyRequest { user: SessionUser | null }
}

const COOKIE = 'catraca_sid';

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, saltHex, hashHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}

function readCookie(req: FastifyRequest, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function createSession(reply: FastifyReply, userId: string) {
  const token = newSessionToken();
  await pool.query('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, userId]);
  reply.header('set-cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax`);
}

/** Exige usuário logado (qualquer papel). Retorna null e já respondeu se não houver. */
export function requireUser(req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  if (!req.user) {
    reply.redirect(`/login?next=${encodeURIComponent(req.url)}`);
    return null;
  }
  return req.user;
}

/** Exige papel específico. Visitante → login; papel errado → 403. */
export function requireRole(req: FastifyRequest, reply: FastifyReply, role: Role): SessionUser | null {
  const user = requireUser(req, reply);
  if (!user) return null;
  if (user.role !== role) {
    sendPage(reply, 'Acesso negado', user, html`<h1>Acesso negado</h1><p>Esta área não está disponível para a sua conta.</p>`, 403);
    return null;
  }
  return user;
}

function safeNext(next: unknown, fallback: string): string {
  const s = typeof next === 'string' ? next : '';
  return s.startsWith('/') && !s.startsWith('//') ? s : fallback;
}

function homeFor(user: SessionUser): string {
  return user.role === 'organizer' ? '/org' : '/';
}

function loginForm(error?: string, email = '', next = '') {
  return html`
    <h1>Entrar</h1>
    ${error ? html`<p class="error">${error}</p>` : ''}
    <form method="post" action="/login">
      <input type="hidden" name="next" value="${next}">
      <label>E-mail <input type="email" name="email" value="${email}" required></label>
      <label>Senha <input type="password" name="password" required></label>
      <button type="submit">Entrar</button>
    </form>
    <p>Não tem conta? <a href="/signup">Crie a sua</a>.</p>`;
}

function signupForm(error?: string, values: { name?: string; email?: string } = {}) {
  return html`
    <h1>Criar conta de participante</h1>
    ${error ? html`<p class="error">${error}</p>` : ''}
    <form method="post" action="/signup">
      <label>Nome <input type="text" name="name" value="${values.name ?? ''}" required></label>
      <label>E-mail <input type="email" name="email" value="${values.email ?? ''}" required></label>
      <label>Senha <input type="password" name="password" minlength="6" required></label>
      <button type="submit">Criar conta</button>
    </form>`;
}

async function auth(app: FastifyInstance) {
  app.decorateRequest('user', null);

  // Carrega o usuário da sessão em toda requisição.
  app.addHook('onRequest', async (req, reply) => {
    req.user = null;
    const token = readCookie(req, COOKIE);
    if (token) {
      const r = await pool.query<SessionUser>(
        `SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1`,
        [token],
      );
      req.user = r.rows[0] ?? null;
    }

    // R13: toda a área /org é exclusiva de organizador (as rotas de F02/F06 também checam posse).
    const path = req.url.split('?')[0] ?? '';
    if (path === '/org' || path.startsWith('/org/')) {
      if (!requireRole(req, reply, 'organizer')) return reply;
    }
  });

  app.get('/login', async (req, reply) => {
    const q = req.query as { next?: string };
    return sendPage(reply, 'Entrar', req.user, loginForm(undefined, '', q.next ?? ''));
  });

  app.post('/login', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, string>;
    const email = String(b.email ?? '').trim().toLowerCase();
    const r = await pool.query<SessionUser & { password_hash: string }>(
      'SELECT id, name, email, role, password_hash FROM users WHERE email = $1', [email]);
    const row = r.rows[0];
    if (!row || !(await verifyPassword(String(b.password ?? ''), row.password_hash))) {
      return sendPage(reply, 'Entrar', null, loginForm('E-mail ou senha inválidos', email, b.next ?? ''), 401);
    }
    await createSession(reply, row.id);
    return reply.redirect(safeNext(b.next, homeFor(row)), 303);
  });

  app.get('/signup', async (req, reply) => sendPage(reply, 'Criar conta', req.user, signupForm()));

  app.post('/signup', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, string>;
    const name = String(b.name ?? '').trim();
    const email = String(b.email ?? '').trim().toLowerCase();
    const password = String(b.password ?? '');
    const values = { name, email };
    if (!name) return sendPage(reply, 'Criar conta', null, signupForm('Informe o nome', values), 422);
    if (!EMAIL_RE.test(email)) return sendPage(reply, 'Criar conta', null, signupForm('E-mail inválido', values), 422);
    if (password.length < 6) return sendPage(reply, 'Criar conta', null, signupForm('A senha precisa ter pelo menos 6 caracteres', values), 422);
    const id = newId('usr');
    const ins = await pool.query(
      `INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, 'participant')
       ON CONFLICT (email) DO NOTHING`,
      [id, name, email, await hashPassword(password)]);
    if (ins.rowCount === 0) return sendPage(reply, 'Criar conta', null, signupForm('Este e-mail já está cadastrado', values), 409);
    await createSession(reply, id);
    return reply.redirect('/', 303);
  });

  app.post('/logout', async (req, reply) => {
    const token = readCookie(req, COOKIE);
    if (token) await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
    reply.header('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return reply.redirect('/', 303);
  });
}

/** fastify-plugin: os hooks valem para todas as rotas do app, não só as deste plugin. */
export const authPlugin = fp(auth, { name: 'catraca-auth' });
