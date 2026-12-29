import { config } from '../../config.ts';
import { pool } from '../../db.ts';

/**
 * F03 — entrega as respostas do gateway simulado (R08, R11).
 * A resposta "chega" em gateway_respond_at; só ingressos ainda `pending` mudam, então um ingresso
 * cancelado pelo cancelamento do evento nunca é alterado por resposta tardia.
 */
export async function processDueGatewayResponses(): Promise<number> {
  const r = await pool.query(
    `UPDATE tickets
        SET status = CASE gateway_outcome WHEN 'approved' THEN 'confirmed' ELSE 'declined' END,
            resolved_at = clock_timestamp()
      WHERE status = 'pending' AND gateway_respond_at <= clock_timestamp()`,
  );
  return r.rowCount ?? 0;
}

/** Roda processDueGatewayResponses a cada intervalo, sem sobrepor execuções; erros são logados e não derrubam o processo. */
export function startGatewayWorker(intervalMs: number = config.workerIntervalMs): { stop: () => void } {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const tick = async () => {
    if (stopped) return;
    try {
      await processDueGatewayResponses();
    } catch (err) {
      console.error('[gateway-worker] erro ao processar respostas do gateway:', err);
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  timer = setTimeout(tick, intervalMs);

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
