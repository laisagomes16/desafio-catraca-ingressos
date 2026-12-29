import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateGateway } from '../src/features/sales/gateway.ts';

test('F03-AC3: tabela do gateway por final do cartão, faixas em escala 1 e escala reduzida', () => {
  const cases = [
    { card: '4111111111110001', outcome: 'approved', min: 2000, max: 5000 },
    { card: '4111111111110002', outcome: 'declined', min: 2000, max: 5000 },
    { card: '4111111111110003', outcome: 'approved', min: 30000, max: 40000 },
    { card: '4111111111110004', outcome: 'declined', min: 30000, max: 40000 },
    { card: '4111111111119999', outcome: 'declined', min: 2000, max: 5000 },
  ] as const;
  for (const c of cases) {
    const lo = simulateGateway(c.card, { scale: 1, random: () => 0 });
    const hi = simulateGateway(c.card, { scale: 1, random: () => 0.999999 });
    assert.equal(lo.outcome, c.outcome, c.card);
    assert.equal(hi.outcome, c.outcome, c.card);
    assert.equal(lo.delayMs, c.min, c.card);
    assert.equal(hi.delayMs, c.max, c.card);
    for (let i = 0; i < 200; i++) {
      const r = simulateGateway(c.card, { scale: 1 });
      assert.ok(r.delayMs >= c.min && r.delayMs <= c.max, `${c.card}: ${r.delayMs}`);
    }
    const mid = simulateGateway(c.card, { scale: 1, random: () => 0.5 });
    const scaled = simulateGateway(c.card, { scale: 0.01, random: () => 0.5 });
    assert.equal(scaled.delayMs, Math.round(mid.delayMs * 0.01), c.card);
    assert.equal(scaled.outcome, c.outcome);
  }
});
