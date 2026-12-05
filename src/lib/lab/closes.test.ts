// Run: node --test src/lib/lab/closes.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applySplit,
  dayLabel,
  daysToFetch,
  newYorkDate,
  pickCloses,
  pickSplits,
  toTable,
  todayMarket,
  type DayRow,
} from './closes.ts';
import { simulate } from './portfolio.ts';
import { BENCHMARK_SYMBOL, UNIVERSE } from './universe.ts';
import { updatePrices, type UpdateDeps } from './update.ts';

const SYMBOLS = new Set(['AAPL', 'SPY']);

test('New York date: 03:00 UTC is still the previous day', () => {
  assert.equal(newYorkDate(new Date('2026-12-05T03:00:00Z')), '2026-12-04');
  assert.equal(newYorkDate(new Date('2026-12-05T06:30:00Z')), '2026-12-05');
});

test('days to fetch skip weekends, stop before today, respect the limit', () => {
  // 2026-12-04 is a Friday.
  assert.deepEqual(daysToFetch('2026-12-03', '2026-12-08', 20, 8), [
    '2026-12-04',
    '2026-12-07',
  ]);
  assert.deepEqual(daysToFetch('2026-12-07', '2026-12-08', 20, 8), []);
  assert.deepEqual(daysToFetch(null, '2026-12-08', 3, 8), [
    '2026-12-03',
    '2026-12-04',
    '2026-12-07',
  ]);
  assert.deepEqual(daysToFetch(null, '2026-12-08', 3, 2), [
    '2026-12-03',
    '2026-12-04',
  ]);
});

test('closes: listed symbols only; a holiday is empty; a bad shape is null', () => {
  const json = {
    resultsCount: 3,
    results: [
      { T: 'AAPL', c: 190.5 },
      { T: 'ZZZZ', c: 1 },
      { T: 'SPY', c: -1 },
    ],
  };
  assert.deepEqual(pickCloses(json, SYMBOLS), { AAPL: 190.5 });
  assert.deepEqual(pickCloses({ resultsCount: 0 }, SYMBOLS), {});
  assert.equal(pickCloses({ status: 'ERROR' }, SYMBOLS), null);
  assert.equal(pickCloses('nope', SYMBOLS), null);
});

test('splits: factor is old shares over new shares', () => {
  const json = {
    results: [
      {
        ticker: 'AAPL',
        execution_date: '2026-12-07',
        split_from: 1,
        split_to: 4,
      },
      {
        ticker: 'ZZZZ',
        execution_date: '2026-12-07',
        split_from: 1,
        split_to: 2,
      },
    ],
  };
  assert.deepEqual(pickSplits(json, SYMBOLS), [
    { symbol: 'AAPL', day: '2026-12-07', factor: 0.25 },
  ]);
  assert.deepEqual(pickSplits({ status: 'OK' }, SYMBOLS), []);
  assert.equal(
    pickSplits(
      {
        results: [
          { ticker: 'AAPL', execution_date: 'x', split_from: 1, split_to: 4 },
        ],
      },
      SYMBOLS,
    ),
    null,
  );
});

test('a split rescales only earlier rows of that symbol', () => {
  const rows: DayRow[] = [
    { day: '2026-12-03', closes: { AAPL: 400, SPY: 600 } },
    { day: '2026-12-04', closes: { SPY: 601 } },
    { day: '2026-12-07', closes: { AAPL: 101, SPY: 602 } },
  ];
  const changed = applySplit(rows, {
    symbol: 'AAPL',
    day: '2026-12-07',
    factor: 0.25,
  });
  assert.deepEqual(changed, [
    { day: '2026-12-03', closes: { AAPL: 100, SPY: 600 } },
  ]);
});

test('table and market: sorted days, gaps as null, cash earns nothing', () => {
  const table = toTable(
    [
      { day: '2026-12-04', closes: { SPY: 601 } },
      { day: '2026-12-03', closes: { AAPL: 100, SPY: 600 } },
    ],
    ['AAPL', 'SPY'],
  );
  assert.deepEqual(table, {
    days: ['2026-12-03', '2026-12-04'],
    closes: { AAPL: [100, null], SPY: [600, 601] },
  });
  const market = todayMarket(table);
  assert.deepEqual(market.cashReturns, [0, 0]);
  const run = simulate(market, 1000, 0, 1, [
    { at: '2026-12-03', asset: 'AAPL', side: 'buy', dollars: 500 },
  ]);
  assert.deepEqual(run.values, [1000, 1000]);
  assert.equal(dayLabel('2026-12-04'), 'Dec 4, 2026');
});

test('the universe: unique symbols, benchmark first', () => {
  const symbols = UNIVERSE.map((l) => l.symbol);
  assert.equal(new Set(symbols).size, symbols.length);
  assert.equal(symbols[0], BENCHMARK_SYMBOL);
  for (const s of symbols) assert.match(s, /^[A-Z]{1,5}(\.[A-Z])?$/);
});

// A fake price source and table for the update run.
function fakes(opts: {
  stored?: DayRow[];
  prices: Record<string, Record<string, number>>;
  splits?: object[];
  failDay?: string;
}) {
  const db = new Map((opts.stored ?? []).map((r) => [r.day, r]));
  const calls: string[] = [];
  const deps: UpdateDeps = {
    today: '2026-12-08',
    lastDay: async () => [...db.keys()].sort().at(-1) ?? null,
    fetchSplits: async (from, to) => {
      calls.push(`splits ${from}..${to}`);
      return { results: opts.splits ?? [] };
    },
    fetchDay: async (day) => {
      calls.push(`day ${day}`);
      if (day === opts.failDay) throw new Error('rate_limited');
      const closes = opts.prices[day] ?? {};
      return {
        resultsCount: Object.keys(closes).length,
        results: Object.entries(closes).map(([T, c]) => ({ T, c })),
      };
    },
    rowsBefore: async (day) => [...db.values()].filter((r) => r.day < day),
    saveRows: async (rows) => {
      for (const r of rows) db.set(r.day, r);
    },
    deleteBefore: async (day) => {
      for (const k of [...db.keys()]) if (k < day) db.delete(k);
    },
    pause: async () => {},
  };
  return { db, calls, deps };
}

test('update: stores new days, skips holidays, applies a split once', async () => {
  const { db, calls, deps } = fakes({
    stored: [{ day: '2026-12-02', closes: { AAPL: 400, SPY: 600 } }],
    prices: {
      '2026-12-03': { AAPL: 404, SPY: 601 },
      '2026-12-07': { AAPL: 102, SPY: 603 },
    },
    splits: [
      {
        ticker: 'AAPL',
        execution_date: '2026-12-07',
        split_from: 1,
        split_to: 4,
      },
    ],
  });
  const result = await updatePrices(deps, SYMBOLS, {
    backfill: 20,
    perRun: 8,
    keepDays: 400,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.stored, ['2026-12-03', '2026-12-07']);
  assert.deepEqual(result.empty, ['2026-12-04']);
  assert.equal(result.splitsApplied, 1);
  assert.equal(calls[0], 'splits 2026-12-03..2026-12-07');
  assert.deepEqual(
    [...db.values()].map((r) => r.closes.AAPL),
    [100, 101, 102],
  );
});

test('update: a failure stops the run; the next run resumes', async () => {
  const prices = {
    '2026-12-03': { SPY: 601 },
    '2026-12-04': { SPY: 602 },
    '2026-12-07': { SPY: 603 },
  };
  const first = fakes({ prices, failDay: '2026-12-04' });
  const r1 = await updatePrices(first.deps, SYMBOLS, {
    backfill: 3,
    perRun: 8,
    keepDays: 400,
  });
  assert.equal(r1.ok, false);
  assert.equal(r1.error, 'rate_limited');
  assert.deepEqual(r1.stored, ['2026-12-03']);

  const second = fakes({
    stored: [...first.db.values()],
    prices,
  });
  const r2 = await updatePrices(second.deps, SYMBOLS);
  assert.deepEqual(r2.stored, ['2026-12-04', '2026-12-07']);
  assert.deepEqual(
    [...second.db.keys()],
    ['2026-12-03', '2026-12-04', '2026-12-07'],
  );
});

test('update: drops rows older than the keep window', async () => {
  const { db, deps } = fakes({
    stored: [
      { day: '2025-01-02', closes: { SPY: 500 } },
      { day: '2026-12-07', closes: { SPY: 603 } },
    ],
    prices: {},
  });
  const r = await updatePrices(deps, SYMBOLS);
  assert.equal(r.ok, true);
  assert.deepEqual([...db.keys()], ['2026-12-07']);
});
