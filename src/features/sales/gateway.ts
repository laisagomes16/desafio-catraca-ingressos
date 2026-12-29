import { config } from '../../config.ts';

/** F03 — gateway de pagamento simulado (R08). Função pura: decide resultado e atraso pelo final do cartão. */
export type GatewayOutcome = 'approved' | 'declined';

interface Rule { outcome: GatewayOutcome; minMs: number; maxMs: number }

const FAST = { minMs: 2000, maxMs: 5000 };
const SLOW = { minMs: 30000, maxMs: 40000 };

const RULES: Record<string, Rule> = {
  '0001': { outcome: 'approved', ...FAST },
  '0002': { outcome: 'declined', ...FAST },
  '0003': { outcome: 'approved', ...SLOW },
  '0004': { outcome: 'declined', ...SLOW },
};
const DEFAULT_RULE: Rule = { outcome: 'declined', ...FAST };

/**
 * Resultado e atraso da resposta do gateway para um cartão.
 * delayMs = base sorteada na faixa do brief × scale (padrão: config.gatewayDelayScale, 1 no modo padrão).
 */
export function simulateGateway(
  cardNumber: string,
  opts: { scale?: number; random?: () => number } = {},
): { outcome: GatewayOutcome; delayMs: number } {
  const scale = opts.scale ?? config.gatewayDelayScale;
  const random = opts.random ?? Math.random;
  const rule = RULES[String(cardNumber).slice(-4)] ?? DEFAULT_RULE;
  const r = Math.min(Math.max(random(), 0), 1);
  const base = Math.round(rule.minMs + r * (rule.maxMs - rule.minMs));
  return { outcome: rule.outcome, delayMs: Math.round(base * scale) };
}
