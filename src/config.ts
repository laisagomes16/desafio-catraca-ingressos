export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://catraca:catraca@localhost:5432/catraca',
  partnerApiKey: process.env.PARTNER_API_KEY ?? 'catraca-parceiro-demo-2026',
  /** Multiplica os atrasos do gateway simulado. 1 = modo padrão (brief). Só testes usam outro valor. */
  gatewayDelayScale: Number(process.env.GATEWAY_DELAY_SCALE ?? 1),
  workerIntervalMs: Number(process.env.WORKER_INTERVAL_MS ?? 250),
};
