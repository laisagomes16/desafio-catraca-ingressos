import type { FastifyReply } from 'fastify';
import type { SessionUser } from './auth.ts';

export class SafeHtml {
  readonly value: string;
  constructor(value: string) { this.value = value; }
  toString(): string { return this.value; }
}

export function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function raw(s: string): SafeHtml { return new SafeHtml(s); }

function render(v: unknown): string {
  if (v instanceof SafeHtml) return v.value;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === null || v === undefined || v === false) return '';
  return escapeHtml(v);
}

/** Template tag com escape automático. Use raw() ou outro html`` para trechos confiáveis. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0] ?? '';
  values.forEach((v, i) => { out += render(v) + (strings[i + 1] ?? ''); });
  return new SafeHtml(out);
}

export function layout(title: string, user: SessionUser | null, body: SafeHtml): string {
  const nav = html`
    <a href="/">Vitrine</a>
    ${user?.role === 'participant' ? html`<a href="/me/tickets">Meus ingressos</a>` : ''}
    ${user?.role === 'organizer' ? html`<a href="/org">Área do organizador</a>` : ''}
    ${user
      ? html`<span class="who">${user.name}</span>
             <form method="post" action="/logout" class="inline"><button type="submit">Sair</button></form>`
      : html`<a href="/login">Entrar</a> <a href="/signup">Criar conta</a>`}`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Catraca</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 900px; margin: 0 auto; padding: 1rem; line-height: 1.4; }
  header { display: flex; gap: 1rem; align-items: center; border-bottom: 1px solid #ccc; padding-bottom: .5rem; margin-bottom: 1rem; flex-wrap: wrap; }
  header .brand { font-weight: bold; margin-right: auto; }
  form.inline { display: inline; }
  .error { color: #b00020; font-weight: bold; }
  .notice { color: #0a6b2d; font-weight: bold; }
  .message { font-size: 1.3rem; font-weight: bold; padding: .5rem; border: 2px solid #333; display: inline-block; }
  table { border-collapse: collapse; } td, th { border: 1px solid #ccc; padding: .3rem .6rem; text-align: left; }
  label { display: block; margin: .4rem 0; } section { margin: 1.5rem 0; }
</style>
</head>
<body>
<header><span class="brand">🎟️ Catraca</span>${nav.value}</header>
<main>
${body.value}
</main>
</body>
</html>`;
}

export function sendPage(reply: FastifyReply, title: string, user: SessionUser | null, body: SafeHtml, status = 200) {
  return reply.code(status).type('text/html; charset=utf-8').send(layout(title, user, body));
}
