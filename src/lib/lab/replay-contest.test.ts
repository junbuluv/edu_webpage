// Run: node --test src/lib/lab/replay-contest.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  advance,
  challengeError,
  challengeFor,
  challengeLabel,
  monthKey,
  revealUpTo,
} from './replay-contest.ts';
import { canSeeResults, resolveOrders, standings } from './contest.ts';
import type { ReplayData } from './replay.ts';

const data = JSON.parse(
  readFileSync(new URL('./replay.json', import.meta.url), 'utf8'),
) as ReplayData;

test('a challenge is masked, rebased to 100, and knows its real dates', () => {
  const c = challengeFor(data, '1973-01', 24)!;
  assert.equal(c.market.periods.length, 25);
  assert.equal(c.market.periods[0], 'M000');
  assert.equal(c.market.periods[24], 'M024');
  assert.equal(challengeLabel('M024'), 'Month 24');
  for (const series of Object.values(c.market.prices)) {
    assert.ok(Math.abs(series[0]! - 100) < 1e-9);
  }
  assert.equal(c.from, 'Jan 1973');
  assert.equal(c.to, 'Dec 1974');
  // Month 1's market return is January 1973's.
  const i = (1973 - 1926) * 12 - 6;
  const jan73 = data.assets[0].returns[i];
  assert.ok(
    Math.abs(c.market.prices.market[1]! / 100 - 1 - jan73 / 100) < 1e-9,
  );
  assert.equal(c.factors.rf[1], data.rf[i] / 100);
});

test('the data must cover the stretch', () => {
  assert.equal(challengeFor(data, '1926-07', 12), null);
  assert.equal(challengeFor(data, '2026-01', 24), null);
  assert.equal(challengeError(data, '2000-03', 24), null);
  assert.equal(challengeError(data, '2000-03', 18), 'replay_period');
  assert.equal(challengeError(data, '2000-13', 24), 'replay_period');
});

test('the browser gets months up to its progress and nothing later', () => {
  const c = challengeFor(data, '2007-10', 24)!;
  const r = revealUpTo(c, 5);
  assert.deepEqual(r.market.periods, [
    'M000',
    'M001',
    'M002',
    'M003',
    'M004',
    'M005',
  ]);
  for (const series of Object.values(r.market.prices)) {
    assert.equal(series.length, 6);
  }
  for (const series of Object.values(r.factors)) assert.equal(series.length, 6);
  assert.equal(r.market.cashReturns.length, 6);
  assert.equal(revealUpTo(c, 99).market.periods.length, 25);
});

test('advancing: one month or a year, never past the end', () => {
  assert.deepEqual(advance(0, 24, 1), { progress: 1 });
  assert.deepEqual(advance(20, 24, 12), { progress: 24 });
  assert.ok('error' in advance(24, 24, 1));
  assert.ok('error' in advance(0, 24, 3));
});

test('replay orders resolve on masked months; only finished entries rank', () => {
  const c = challengeFor(data, '1990-01', 24)!;
  const order = (asset: string, month: number) => ({
    asset,
    side: 'buy' as const,
    dollars: 100_000,
    placedAt: '2026-12-05T15:00:00Z',
    notBefore: monthKey(month),
  });
  const { filled, pending } = resolveOrders(
    [order('tech', 0), order('market', 30)],
    c.market.periods,
    0,
  );
  assert.deepEqual(
    filled.map((o) => o.at),
    ['M000'],
  );
  assert.equal(pending.length, 1);

  const rows = standings(
    { startsOn: 'M000', endsOn: 'M024', shortsAllowed: false, closedAt: null },
    c.market,
    c.factors,
    'market',
    [
      { userId: 'a', nickname: 'Techie', orders: [order('tech', 0)] },
      { userId: 'b', nickname: 'Utility', orders: [order('utilities', 0)] },
    ],
    { periodsPerYear: 12, minPeriods: 12 },
  );
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.status === 'ranked'));
  assert.deepEqual(
    rows.map((r) => r.rank),
    [1, 2],
  );
});

test('results stay hidden from a student who has not finished', () => {
  assert.equal(canSeeResults('replay', 'running', false, false), false);
  assert.equal(canSeeResults('replay', 'running', false, true), true);
  assert.equal(canSeeResults('replay', 'running', true, false), true);
  assert.equal(canSeeResults('replay', 'ended', false, false), true);
  assert.equal(canSeeResults('today', 'running', false, false), true);
});
