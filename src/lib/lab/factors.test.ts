// Run: node --test src/lib/lab/factors.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  factorFits,
  holdingStats,
  riskFree,
  type FactorSeries,
} from './factors.ts';

const close = (a: number, b: number, tol = 1e-9) =>
  assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

// 40 periods of made-up factor returns that are not collinear.
const N = 40;
const wave = (k: number, scale: number) =>
  Array.from({ length: N }, (_, t) => scale * Math.sin(k * (t + 1)));
const F: FactorSeries = {
  mktRf3: wave(1.1, 0.04),
  smb3: wave(2.3, 0.02),
  hml3: wave(3.7, 0.02),
  mktRf5: wave(1.1, 0.04),
  smb5: wave(2.9, 0.02),
  hml5: wave(3.7, 0.02),
  rmw: wave(5.3, 0.01),
  cma: wave(7.1, 0.01),
  rf: Array.from({ length: N }, () => 0.003),
};

test('the fits recover a known alpha and loadings exactly', () => {
  // Excess return = 0.001 + 1.2 Mkt + 0.5 SMB - 0.3 HML (3-factor series).
  const returns = Array.from(
    { length: N - 1 },
    (_, i) =>
      0.003 +
      0.001 +
      1.2 * F.mktRf3[i + 1]! +
      0.5 * F.smb3[i + 1]! -
      0.3 * F.hml3[i + 1]!,
  );
  const [capm, ff3, ff5] = factorFits(returns, F, 1, 12, 12);
  close(ff3.alpha!, 0.012);
  close(ff3.r2!, 1);
  assert.deepEqual(
    ff3.loadings!.map((l) => Math.round(l.value * 1e9) / 1e9),
    [1.2, 0.5, -0.3],
  );
  assert.equal(ff3.n, N - 1);
  // The 1-factor model misses size and value, so it fits worse.
  assert.ok(capm.r2! < 1);
  assert.equal(ff5.loadings!.length, 5);
});

test('unpublished periods are left out; too few means no fit', () => {
  const late: FactorSeries = {
    ...F,
    rmw: F.rmw.map((v, t) => (t < 30 ? null : v)),
  };
  const returns = F.mktRf3.slice(1).map((m) => 0.003 + m!);
  const fits = factorFits(returns, late, 1, 12, 12);
  assert.equal(fits[0].n, N - 1);
  // The 5-factor model has only periods 30 to 39: 10, below 12.
  assert.equal(fits[2].n, 10);
  assert.equal(fits[2].alpha, null);
  assert.equal(fits[2].loadings, null);
});

test('risk-free rate: the factor file where published, else cash', () => {
  const f = { ...F, rf: [0.001, null, 0.002] } as FactorSeries;
  assert.deepEqual(riskFree(f, [0, 0.005, 0.005]), [0.001, 0.005, 0.002]);
  assert.deepEqual(riskFree(null, [0, 0.005]), [0, 0.005]);
});

test('holding statistics cover only the periods since the position opened', () => {
  const prices = [100, 200, 100, 110, null, 121, 133.1];
  const rf = prices.map(() => 0);
  const h = holdingStats(prices, 2, 6, rf, null, 12, 3);
  // From 100 at period 2 to 133.1: four returns of 10%, 0%, 10%, 10%.
  assert.equal(h.periods, 4);
  close(h.totalReturn, 0.331);
  assert.ok(h.volatility! > 0);
  assert.ok(h.sharpe! > 0);
  assert.deepEqual(h.fits, []);
  const young = holdingStats(prices, 5, 6, rf, null, 12, 3);
  assert.equal(young.volatility, null);
  assert.equal(young.sharpe, null);
});
