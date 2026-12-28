import { randomBytes, randomInt } from 'node:crypto';

// ---------- IDs e códigos ----------
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newId(prefix: 'evt' | 'tkt' | 'usr'): string {
  let s = '';
  for (let i = 0; i < 10; i++) s += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  return `${prefix}_${s}`;
}

/** Código de ingresso: 8 caracteres sem ambíguos (sem 0/O, 1/I). Unicidade garantida pelo UNIQUE + retry. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newTicketCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export function newSessionToken(): string {
  return randomBytes(32).toString('hex');
}

// ---------- Dinheiro ----------
export function formatBRL(cents: number): string {
  const reais = Math.floor(Math.abs(cents) / 100);
  const centavos = String(Math.abs(cents) % 100).padStart(2, '0');
  const milhar = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${cents < 0 ? '-' : ''}R$ ${milhar},${centavos}`;
}

/** Aceita "150", "150,00", "150.00", "1.500,50", "R$ 150,00". Retorna null se inválido. */
export function parseBRLToCents(input: string): number | null {
  let s = String(input ?? '').trim().replace(/^R\$\s*/i, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

// ---------- Datas (fuso do produto: America/Sao_Paulo, -03:00, sem horário de verão) ----------
export const TZ_OFFSET = '-03:00';
const OFFSET_MS = -3 * 60 * 60 * 1000;

/** "2027-01-15T21:00" (datetime-local) ou ISO com offset → Date. Sem offset, assume -03:00. */
export function parseLocalDateTime(input: string): Date | null {
  const s = String(input ?? '').trim();
  if (!s) return null;
  let iso = s;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) iso = `${s}:00${TZ_OFFSET}`;
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s)) iso = `${s}${TZ_OFFSET}`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function shifted(d: Date): string {
  return new Date(d.getTime() + OFFSET_MS).toISOString(); // "YYYY-MM-DDTHH:MM:SS.sssZ" no horário local
}

/** "2026-12-05T21:00:00-03:00" — formato da API de parceiros. */
export function formatApiDate(d: Date): string {
  return `${shifted(d).slice(0, 19)}${TZ_OFFSET}`;
}

/** Valor para <input type="datetime-local">. */
export function formatInputDate(d: Date): string {
  return shifted(d).slice(0, 16);
}

/** "05/12/2026 21:00" */
export function formatDisplayDate(d: Date): string {
  const s = shifted(d);
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;
}

// ---------- Status ----------
export type TicketStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded';
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
};
export type EventStatus = 'draft' | 'published' | 'cancelled';
export const EVENT_STATUS_LABEL: Record<EventStatus, string> = {
  draft: 'rascunho',
  published: 'publicado',
  cancelled: 'cancelado',
};

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
