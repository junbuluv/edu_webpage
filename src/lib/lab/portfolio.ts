// Paper trading engine for the Lab: replays a list of orders against a table
// of prices and gives the portfolio's value in every period. Both Lab pages
// use it (past months, recent days). Pure and alias-free so `node --test`
// can run it.
//
// An order buys a dollar amount or sells a fraction of a holding, never a
// number of shares. Units are worked out from the stored prices each time,
// so when a stock split rescales a stock's past prices, every portfolio that
// holds it stays right. Long only: no borrowing, no short sales, no fees.

export type Order =
  | { at: string; asset: string; side: 'buy'; dollars: number }
  | { at: string; asset: string; side: 'sell'; fraction: number };

export interface Market {
  /** Period keys in ascending order ('YYYY-MM' or 'YYYY-MM-DD'). */
  periods: string[];
  /** Each asset's price at the end of each period; null when missing. */
  prices: Record<string, (number | null)[]>;
  /** Return on cash over each period, as a decimal; entry 0 is unused. */
  cashReturns: number[];
}

export interface Position {
  units: number;
  /** Dollars paid for the units still held. */
  cost: number;
}

export interface Book {
  cash: number;
  positions: Record<string, Position>;
}

export interface Run {
  /** Portfolio value at the end of each period, from start to end. */
  values: number[];
  /** Cash and holdings after the last period. */
  book: Book;
  /** Each asset's latest known price at the last period. */
  prices: Record<string, number>;
}

// Floating-point slack, in dollars, when comparing an order with cash.
const SLACK = 1e-6;

/** Why an order cannot fill, in words for the student; null when it can. */
export function orderError(
  book: Book,
  order: Order,
  price: number | undefined,
): string | null {
  if (price === undefined || !(price > 0)) {
    return 'There is no price for this asset yet.';
  }
  if (order.side === 'buy') {
    if (!(order.dollars > 0)) return 'Enter an amount above $0.';
    if (order.dollars > book.cash + SLACK) return 'Not enough cash.';
    return null;
  }
  if (!(order.fraction > 0 && order.fraction <= 1)) {
    return 'Enter a share of the holding from 1% to 100%.';
  }
  if (!book.positions[order.asset]) return 'You do not hold this asset.';
  return null;
}

function fill(book: Book, order: Order, price: number): void {
  const held = book.positions[order.asset];
  if (order.side === 'buy') {
    const spend = Math.min(order.dollars, book.cash);
    book.cash -= spend;
    book.positions[order.asset] = {
      units: (held?.units ?? 0) + spend / price,
      cost: (held?.cost ?? 0) + spend,
    };
    return;
  }
  book.cash += held.units * order.fraction * price;
  if (order.fraction >= 1) {
    delete book.positions[order.asset];
  } else {
    held.units *= 1 - order.fraction;
    held.cost *= 1 - order.fraction;
  }
}

export function bookValue(book: Book, prices: Record<string, number>): number {
  let value = book.cash;
  for (const [asset, p] of Object.entries(book.positions)) {
    value += p.units * (prices[asset] ?? 0);
  }
  return value;
}

/**
 * Start with `startCash` at period `start`, then for each period through
 * `end`: grow cash by that period's cash return (from the second period),
 * fill that period's orders at its prices in the order given, and record the
 * value. A missing price carries the last known one forward. Orders outside
 * the window or that cannot fill are skipped.
 */
export function simulate(
  market: Market,
  startCash: number,
  start: number,
  end: number,
  orders: Order[],
): Run {
  const index = new Map(market.periods.map((p, i) => [p, i]));
  const due = new Map<number, Order[]>();
  for (const order of orders) {
    const t = index.get(order.at);
    if (t === undefined || t < start || t > end) continue;
    due.set(t, [...(due.get(t) ?? []), order]);
  }

  const last: Record<string, number> = {};
  const book: Book = { cash: startCash, positions: {} };
  const values: number[] = [];
  for (let t = 0; t <= end; t += 1) {
    for (const [asset, series] of Object.entries(market.prices)) {
      const p = series[t];
      if (p != null && p > 0) last[asset] = p;
    }
    if (t < start) continue;
    if (t > start) book.cash *= 1 + market.cashReturns[t];
    for (const order of due.get(t) ?? []) {
      if (orderError(book, order, last[order.asset]) === null) {
        fill(book, order, last[order.asset]);
      }
    }
    values.push(bookValue(book, last));
  }
  return { values, book, prices: last };
}
