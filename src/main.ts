import { config } from './config.ts';
import { migrate, pool } from './db.ts';
import { seed } from './seed.ts';
import { buildApp } from './server.ts';
import { startGatewayWorker } from './features/sales/worker.ts';

async function waitForDb(retries = 30) {
  for (let i = 0; ; i++) {
    try { await pool.query('SELECT 1'); return; } catch (err) {
      if (i >= retries) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

await waitForDb();
await migrate();
await seed();
const app = await buildApp({ logger: true });
const worker = startGatewayWorker();
await app.listen({ host: '0.0.0.0', port: config.port });

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    worker.stop();
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
