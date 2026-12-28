import Fastify, { type FastifyInstance } from 'fastify';
import formbody from '@fastify/formbody';
import { authPlugin } from './auth.ts';
import { eventsPlugin } from './features/events/routes.ts';
import { storefrontPlugin } from './features/storefront/routes.ts';
import { partnerPlugin } from './features/partner/routes.ts';
import { operationsPlugin } from './features/operations/routes.ts';

/**
 * Monta o app. Cada feature registra seu plugin aqui (um por feature, arquivos próprios),
 * para que features paralelas não editem os mesmos arquivos.
 */
export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(formbody);
  app.get('/health', async () => ({ ok: true }));
  await app.register(authPlugin);
  await app.register(eventsPlugin);       // F02
  await app.register(operationsPlugin);   // F06
  await app.register(storefrontPlugin);   // F04
  await app.register(partnerPlugin);      // F05
  return app;
}
