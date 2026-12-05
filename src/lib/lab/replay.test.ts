// Run: node --test src/lib/lab/replay.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BENCHMARK_ID,
  levels,
  monthKeys,
  monthLabel,
  replayFactors,
  replayMarket,
  type ReplayData,
} from './replay.ts';

const data = JSON.parse(
  readFileSync(new URL('./replay.json', import.meta.url), 'utf8'),
) as ReplayData & { copyright: string; sourceUrl: string };

test('month keys roll over the year; labels read as words', () => {
  assert.deepEqual(monthKeys('1999-11', 4), [
    '1999-11',
    '1999-12',
    '2000-01',
    '2000-02',
  ]);
  assert.equal(monthLabel('2000-01'), 'Jan 2000');
  assert.equal(monthLabel('2026-12'), 'Dec 2026');
});

test('levels compound percent returns from 100', () => {
  const [a, b] = levels([10, -10]);
  assert.ok(Math.abs(a - 110) < 1e-12);
  assert.ok(Math.abs(b - 99) < 1e-12);
});

test('replay.json: aligned series, the market first, the credit kept', () => {
  assert.equal(data.start, '1926-07');
  assert.equal(data.assets[0].id, BENCHMARK_ID);
  assert.equal(new Set(data.assets.map((a) => a.id)).size, data.assets.length);
  for (const a of data.assets) assert.equal(a.returns.length, data.rf.length);
  assert.match(
    data.copyright,
    /^Copyright \d{4} Eugene F\. Fama and Kenneth R\. French$/,
  );
  assert.match(data.sourceUrl, /^https:\/\/mba\.tuck\.dartmouth\.edu\//);
});

test('the replay market compounds the stored returns', () => {
  const market = replayMarket(data);
  const n = data.rf.length;
  assert.equal(market.periods.length, n);
  assert.equal(market.periods[0], '1926-07');
  const product = data.assets[0].returns.reduce(
    (p, r) => p * (1 + r / 100),
    100,
  );
  const last = market.prices[BENCHMARK_ID][n - 1]!;
  assert.ok(Math.abs(last / product - 1) < 1e-9);
  assert.equal(market.cashReturns[5], data.rf[5] / 100);
});

test('replay factors: decimals on the replay months, 5-factor from July 1963', () => {
  const f = replayFactors(data);
  const months = replayMarket(data).periods;
  assert.equal(f.mktRf3.length, months.length);
  assert.equal(f.mktRf3[0], data.factors.ff3.mktRf[0] / 100);
  const at1963 = months.indexOf('1963-07');
  assert.equal(f.rmw[at1963 - 1], null);
  assert.equal(f.rmw[at1963], data.factors.ff5.rmw[0] / 100);
  assert.equal(f.cma.at(-1), data.factors.ff5.cma.at(-1)! / 100);
  // The market return is the 3-factor Mkt-RF plus the T-bill rate.
  assert.ok(
    Math.abs(
      data.assets[0].returns[9] - (data.factors.ff3.mktRf[9] + data.rf[9]),
    ) < 0.011,
  );
});
