// Run: node --test src/lib/lab/review.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compoundRf,
  histogram,
  percentileOf,
  quantile,
  randomPortfolios,
  seedOf,
} from './review.ts';
import type { Market } from './portfolio.ts';

const close = (a: number, b: number, tol = 1e-9) =>
  assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('percentiles, quantiles and bins', () => {
  const s = [1, 2, 3, 4];
  assert.equal(percentileOf(s, 0), 0);
  assert.equal(percentileOf(s, 2.5), 0.5);
  assert.equal(percentileOf(s, 9), 1);
  assert.equal(percentileOf([], 1), 0);
  assert.equal(quantile(s, 0.5), 2);
  assert.equal(quantile(s, 0.99), 4);
  assert.deepEqual(
    histogram([0, 1, 1, 2, 4], 2).map((b) => b.count),
    [3, 2],
  );
  close(compoundRf([0, 0.01, 0.01], 0, 2), 0.0201);
});

// 30 days, 12 assets with different steady drifts and some wiggle.
const days = Array.from(
  { length: 30 },
  (_, i) => `d${String(i).padStart(2, '0')}`,
);
const market: Market = {
  periods: days,
  prices: Object.fromEntries(
    Array.from({ length: 12 }, (_, a) => [
      `A${a}`,
      days.map(
        (_, t) => 100 * (1 + 0.001 * a) ** t * (1 + 0.01 * Math.sin(t + a)),
      ),
    ]),
  ),
  cashReturns: days.map(() => 0),
};
const symbols = Object.keys(market.prices);

test('random portfolios: the same seed draws the same portfolios', () => {
  const a = randomPortfolios(
    market,
    0,
    29,
    symbols,
    market.cashReturns,
    200,
    5,
    7,
  );
  const b = randomPortfolios(
    market,
    0,
    29,
    symbols,
    market.cashReturns,
    200,
    5,
    7,
  );
  assert.deepEqual(a, b);
  assert.equal(a.totalReturn.length, 200);
  assert.ok(a.totalReturn[0] <= a.totalReturn[199], 'sorted');
  // Each return lies between the worst and best single asset's.
  const singles = symbols.map(
    (s) => market.prices[s][29]! / market.prices[s][0]! - 1,
  );
  assert.ok(a.totalReturn[0] >= Math.min(...singles) - 1e-12);
  assert.ok(a.totalReturn[199] <= Math.max(...singles) + 1e-12);
  const c = randomPortfolios(
    market,
    0,
    29,
    symbols,
    market.cashReturns,
    200,
    5,
    8,
  );
  assert.notDeepEqual(a.totalReturn, c.totalReturn);
});

test('holding every asset leaves nothing to chance', () => {
  const all = randomPortfolios(
    market,
    0,
    29,
    symbols,
    market.cashReturns,
    20,
    12,
    1,
  );
  assert.equal(new Set(all.totalReturn.map((x) => x.toFixed(12))).size, 1);
});

test('assets without a first-day price are not drawn', () => {
  const late: Market = {
    ...market,
    prices: {
      ...market.prices,
      LATE: days.map((_, t) => (t < 5 ? null : 100)),
    },
  };
  const r = randomPortfolios(
    late,
    0,
    29,
    [...symbols, 'LATE'],
    late.cashReturns,
    50,
    13,
    3,
  );
  // Only 12 assets qualify, so every draw holds all 12.
  assert.equal(new Set(r.totalReturn.map((x) => x.toFixed(12))).size, 1);
  assert.equal(seedOf('abc'), seedOf('abc'));
  assert.notEqual(seedOf('abc'), seedOf('abd'));
});
