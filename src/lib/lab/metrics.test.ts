// Run: node --test src/lib/lab/metrics.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maxDrawdown, metrics, returnsOf, stdev } from './metrics.ts';

const close = (a: number, b: number, tol = 1e-9) =>
  assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('returns, standard deviation, drawdown by hand', () => {
  const r = returnsOf([100, 110, 99, 108.9]);
  [0.1, -0.1, 0.1].forEach((x, i) => close(r[i], x));
  // Mean 1/30; squared deviations 2 x (1/15)^2 + (2/15)^2 = 6/225; / 2.
  close(stdev(r), Math.sqrt(3 / 225));
  close(maxDrawdown([100, 120, 90, 95, 130, 117]), 0.25);
  assert.equal(maxDrawdown([1, 2, 3]), 0);
});

test('annual figures from monthly data', () => {
  const values = [100, 110, 99, 108.9];
  const m = metrics(values, values, [0, 0, 0, 0], 12, 3);
  close(m.totalReturn, 0.089);
  close(m.annualReturn!, 1.089 ** 4 - 1);
  // Monthly sd sqrt(3/225) times sqrt(12) is exactly 0.4.
  close(m.volatility!, 0.4);
  close(m.sharpe!, (1 / 30 / Math.sqrt(3 / 225)) * Math.sqrt(12));
});

test('the benchmark against itself has beta 1 and alpha 0', () => {
  const bench = [100, 103, 98, 104, 107, 101];
  const rf = [0, 0.001, 0.001, 0.002, 0.001, 0.001];
  const m = metrics(bench, bench, rf, 12, 3);
  close(m.beta!, 1);
  close(m.alpha!, 0);
  close(m.totalReturn, m.benchmarkReturn);
});

test('a portfolio of twice the benchmark excess return has beta 2', () => {
  const rb = [0.03, -0.02, 0.05, 0.01];
  const bench = [100];
  const port = [100];
  rb.forEach((r, i) => {
    bench.push(bench[i] * (1 + r));
    port.push(port[i] * (1 + 2 * r));
  });
  close(metrics(port, bench, [0, 0, 0, 0, 0], 12, 3).beta!, 2);
});

test('statistics wait for enough returns; all cash has no Sharpe ratio', () => {
  const short = metrics([100, 101], [100, 102], [0, 0], 12, 12);
  assert.equal(short.returns, 1);
  assert.equal(short.volatility, null);
  assert.equal(short.beta, null);
  close(short.totalReturn, 0.01);
  close(short.benchmarkReturn, 0.02);

  const rf = [0, 0.01, 0.01, 0.01];
  const cash = [100, 101, 102.01, 103.0301];
  const m = metrics(cash, [100, 90, 95, 99], rf, 12, 3);
  assert.equal(m.sharpe, null);
  close(m.beta!, 0);
});
