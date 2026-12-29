import { pool } from './db.ts';
import { hashPassword } from './auth.ts';

export const SEED_USERS = [
  { id: 'usr_org_a', name: 'Organizador A', email: 'organizador.a@catraca.dev', password: 'catraca123', role: 'organizer' },
  { id: 'usr_org_b', name: 'Organizador B', email: 'organizador.b@catraca.dev', password: 'catraca123', role: 'organizer' },
  { id: 'usr_part_1', name: 'Participante Seed', email: 'participante@catraca.dev', password: 'catraca123', role: 'participant' },
] as const;

/** Idempotente: pode rodar a cada subida. Recoloca a senha documentada caso tenha mudado. */
export async function seed(): Promise<void> {
  for (const u of SEED_USERS) {
    await pool.query(
      `INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, password_hash = EXCLUDED.password_hash`,
      [u.id, u.name, u.email, await hashPassword(u.password), u.role]);
  }
}
