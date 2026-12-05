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
  const buy = (dollars: number): Order => ({
    at: 'p0',
    asset: 'A',
    side: 'buy',
    dollars,
  });
  assert.equal(orderError(book, buy(100), 10), null);
  assert.equal(orderError(book, buy(100.01), 10), 'Not enough cash.');
  assert.match(orderError(book, buy(0), 10) ?? '', /above \$0/);
  assert.match(orderError(book, buy(50), undefined) ?? '', /no price/);
  const sell = (fraction: number): Order => ({
    at: 'p0',
    asset: 'A',
    side: 'sell',
    fraction,
  });
  assert.equal(orderError(book, sell(0.5), 10), 'You do not hold this asset.');
  const held: Book = { cash: 0, positions: { A: { units: 1, cost: 10 } } };
  assert.equal(orderError(held, sell(1), 10), null);
  assert.match(orderError(held, sell(0), 10) ?? '', /1% to 100%/);
  assert.match(orderError(held, sell(1.5), 10) ?? '', /1% to 100%/);
});

test('buys at the period price, grows cash, values every period', () => {
  const run = simulate(market, 100_000, 0, 2, [
    { at: 'p0', asset: 'A', side: 'buy', dollars: 50_000 },
  ]);
  // 5,000 units of A; cash 50,000 earns 1% in p1, nothing in p2.
  assert.deepEqual(run.values, [100_000, 150_500, 125_500]);
  assert.equal(run.book.positions.A.units, 5000);
  assert.equal(run.book.positions.A.cost, 50_000);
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
});
