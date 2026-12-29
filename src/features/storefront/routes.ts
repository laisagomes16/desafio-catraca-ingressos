import type { FastifyInstance } from 'fastify';
import { html, sendPage } from '../../html.ts';

/** F04 — stub criado por F01 (vitrine provisória); a feature F04 implementa este plugin. */
export async function storefrontPlugin(app: FastifyInstance) {
  app.get('/', async (req, reply) => sendPage(reply, 'Vitrine', req.user, html`<h1>Vitrine</h1><p>Nenhum evento à venda.</p>`));
}
