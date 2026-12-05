// Run: node --test src/lib/lab/portfolio.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  orderError,
  simulate,
  type Book,
  type Market,
  type Order,
} from './portfolio.ts';

const market: Market = {
  periods: ['p0', 'p1', 'p2'],
  prices: { A: [10, 20, 15], B: [50, null, 40] },
  cashReturns: [0, 0.01, 0],
};

test('orders that cannot fill are explained', () => {
  const book: Book = { cash: 100, positions: {} };
  const at = { A: 10 };
  const buy = (dollars: number): Order => ({
    at: 'p0',
    asset: 'A',
    side: 'buy',
    dollars,
  });
  assert.equal(orderError(book, buy(100), at), null);
  assert.equal(orderError(book, buy(100.01), at), 'Not enough cash.');
  assert.match(orderError(book, buy(0), at) ?? '', /above \$0/);
  assert.match(orderError(book, buy(50), {}) ?? '', /no price/);
  const sell = (fraction: number): Order => ({
    at: 'p0',
    asset: 'A',
    side: 'sell',
    fraction,
  });
  assert.equal(orderError(book, sell(0.5), at), 'You do not hold this asset.');
  const held: Book = {
    cash: 0,
    positions: { A: { units: 1, cost: 10, opened: 0 } },
  };
  assert.equal(orderError(held, sell(1), at), null);
  assert.match(orderError(held, sell(0), at) ?? '', /1% to 100%/);
  assert.match(orderError(held, sell(1.5), at) ?? '', /1% to 100%/);
});

test('buys at the period price, grows cash, values every period', () => {
  const run = simulate(market, 100_000, 0, 2, [
    { at: 'p0', asset: 'A', side: 'buy', dollars: 50_000 },
  ]);
  // 5,000 units of A; cash 50,000 earns 1% in p1, nothing in p2.
  assert.deepEqual(run.values, [100_000, 150_500, 125_500]);
  assert.equal(run.book.positions.A.units, 5000);
  assert.equal(run.book.positions.A.cost, 50_000);
  assert.equal(run.book.positions.A.opened, 0);
  assert.deepEqual(run.events, []);
  assert.equal(run.closedAt, null);
});

test('selling a fraction scales units and cost; selling all removes it', () => {
  const run = simulate(market, 1000, 0, 2, [
    { at: 'p0', asset: 'A', side: 'buy', dollars: 1000 },
    { at: 'p1', asset: 'A', side: 'sell', fraction: 0.5 },
  ]);
  assert.equal(run.book.positions.A.units, 50);
  assert.equal(run.book.positions.A.cost, 500);
  assert.equal(run.book.cash, 1000);
  const all = simulate(market, 1000, 0, 2, [
    { at: 'p0', asset: 'A', side: 'buy', dollars: 1000 },
    { at: 'p2', asset: 'A', side: 'sell', fraction: 1 },
  ]);
  assert.deepEqual(all.book, { cash: 1500, positions: {} });
});

test('a missing price carries the last one forward', () => {
  const run = simulate(market, 100, 0, 1, [
    { at: 'p0', asset: 'B', side: 'buy', dollars: 100 },
  ]);
  assert.deepEqual(run.values, [100, 100]);
  assert.equal(run.prices.B, 50);
});

test('a split that rescales past prices leaves the portfolio unchanged', () => {
  const orders: Order[] = [
    { at: 'p0', asset: 'A', side: 'buy', dollars: 600 },
    { at: 'p1', asset: 'A', side: 'sell', fraction: 0.25 },
  ];
  // A 2-for-1 split: the whole stored history is halved.
  const split: Market = {
    ...market,
    prices: { ...market.prices, A: market.prices.A.map((p) => p! / 2) },
  };
  const before = simulate(market, 1000, 0, 2, orders);
  const after = simulate(split, 1000, 0, 2, orders);
  assert.deepEqual(after.values, before.values);
  assert.equal(after.book.positions.A.units, 2 * before.book.positions.A.units);
});

test('orders outside the window or beyond cash are skipped', () => {
  const run = simulate(market, 100, 1, 2, [
    { at: 'p0', asset: 'A', side: 'buy', dollars: 50 },
    { at: 'p1', asset: 'A', side: 'buy', dollars: 500 },
    { at: 'nope', asset: 'A', side: 'buy', dollars: 50 },
  ]);
  assert.deepEqual(run.values, [100, 100]);
  assert.deepEqual(run.book.positions, {});
  // The 500 buy is over cash; the other two are outside the window.
  assert.deepEqual(run.unfilled, [
    { at: 'p1', asset: 'A', side: 'buy', dollars: 500 },
  ]);
  assert.deepEqual(run.exposures, [0, 0]);
});

// Short sales: one asset, flat cash.
const S: Market = {
  periods: ['s0', 's1', 's2', 's3'],
  prices: { X: [100, 80, 120, 200], Y: [50, 50, 50, 50] },
  cashReturns: [0, 0, 0, 0],
};

test('a short sale adds the proceeds to cash and gains when the price falls', () => {
  const run = simulate(S, 1000, 0, 1, [
    { at: 's0', asset: 'X', side: 'short', dollars: 1000 },
  ]);
  assert.deepEqual(run.book.positions.X, {
    units: -10,
    cost: -1000,
    opened: 0,
  });
  assert.equal(run.book.cash, 2000);
  // 10 shares owed at 80: equity 2000 - 800.
  assert.deepEqual(run.values, [1000, 1200]);
  const covered = simulate(S, 1000, 0, 1, [
    { at: 's0', asset: 'X', side: 'short', dollars: 1000 },
    { at: 's1', asset: 'X', side: 'cover', fraction: 1 },
  ]);
  assert.deepEqual(covered.book, { cash: 1200, positions: {} });
});

test('short-sale rules: margin limit, no mixing, the setting, cash to cover', () => {
  const book: Book = { cash: 1000, positions: {} };
  const prices = { X: 100, Y: 50 };
  const short = (dollars: number): Order => ({
    at: 's0',
    asset: 'X',
    side: 'short',
    dollars,
  });
  assert.equal(orderError(book, short(2000), prices), null);
  assert.match(orderError(book, short(2001), prices) ?? '', /margin limit/);
  assert.match(orderError(book, short(10), prices, false) ?? '', /Turn on/);
  const shortX: Book = {
    cash: 2000,
    positions: { X: { units: -10, cost: -1000, opened: 0 } },
  };
  const buyX: Order = { at: 's0', asset: 'X', side: 'buy', dollars: 10 };
  assert.match(orderError(shortX, buyX, prices) ?? '', /Buy to cover/);
  const sellX: Order = { at: 's0', asset: 'X', side: 'sell', fraction: 1 };
  assert.match(orderError(shortX, sellX, prices) ?? '', /buy to cover/);
  // Long 1000 of Y with the proceeds: exposure 2000 = 2 x equity 1000.
  const buyY: Order = { at: 's0', asset: 'Y', side: 'buy', dollars: 1000 };
  assert.equal(orderError(shortX, buyY, prices), null);
  assert.match(
    orderError(shortX, { ...buyY, dollars: 1001 }, prices) ?? '',
    /margin limit/,
  );
  const coverX: Order = { at: 's0', asset: 'X', side: 'cover', fraction: 1 };
  assert.equal(orderError(shortX, coverX, prices), null);
  assert.match(
    orderError({ ...shortX, cash: 999 }, coverX, prices) ?? '',
    /Not enough cash/,
  );
  const longY: Book = {
    cash: 0,
    positions: { Y: { units: 20, cost: 1000, opened: 0 } },
  };
  const shortY: Order = { at: 's0', asset: 'Y', side: 'short', dollars: 10 };
  assert.match(orderError(longY, shortY, prices) ?? '', /Sell it before/);
  assert.match(
    orderError(longY, { ...coverX, asset: 'Y' }, prices) ?? '',
    /no short position/,
  );
});

test('a margin call closes every position when equity drops below 25%', () => {
  // Short 2000 of X at 100 (20 shares), cash 3000. At 120 the debt is 2400:
  // equity 600, positions 2400, exactly 25%: no call. At 200: equity -1000.
  const run = simulate(S, 1000, 0, 3, [
    { at: 's0', asset: 'X', side: 'short', dollars: 2000 },
  ]);
  assert.deepEqual(run.values.slice(0, 3), [1000, 1400, 600]);
  assert.deepEqual(run.events, [
    { at: 's3', kind: 'margin_call', assets: ['X'] },
    { at: 's3', kind: 'closed', assets: [] },
  ]);
  assert.equal(run.closedAt, 3);
  assert.deepEqual(run.values[3], 0);

  // A smaller short with Y held long, and X rising only to 150.
  const called = simulate(
    { ...S, prices: { X: [100, 100, 100, 150], Y: [50, 50, 50, 50] } },
    1000,
    0,
    3,
    [
      { at: 's0', asset: 'X', side: 'short', dollars: 1000 },
      { at: 's0', asset: 'Y', side: 'buy', dollars: 1000 },
    ],
  );
  // At 150: cash 1000, Y 1000, X owed 1500: equity 500 < 25% of 2500.
  assert.deepEqual(called.events, [
    { at: 's3', kind: 'margin_call', assets: ['X', 'Y'] },
  ]);
  assert.deepEqual(called.book, { cash: 500, positions: {} });
  assert.equal(called.values[3], 500);
  assert.equal(called.closedAt, null);
});

test('orders after the account closes are ignored', () => {
  const run = simulate(S, 1000, 0, 3, [
    { at: 's0', asset: 'X', side: 'short', dollars: 2000 },
    { at: 's3', asset: 'Y', side: 'buy', dollars: 10 },
  ]);
  assert.deepEqual(run.book, { cash: 0, positions: {} });
});
