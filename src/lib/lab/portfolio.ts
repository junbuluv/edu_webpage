// Paper trading engine for the Lab: replays a list of orders against a table
// of prices and gives the portfolio's value in every period. Both Lab pages
// use it (past months, recent days). Pure and alias-free so `node --test`
// can run it.
//
// An order buys or sells short a dollar amount, or sells or covers a fraction
// of a position, never a number of shares. Units are worked out from the
// stored prices each time, so when a stock split rescales a stock's past
// prices, every portfolio that holds it stays right. No fees.
//
// Short sales follow simplified broker margin rules: the proceeds go to cash;
// after a buy or short sale, long plus short positions may be at most twice
// the account's equity (50% initial margin); and when equity falls below a
// quarter of those positions (25% maintenance), a margin call closes every
// position at that period's prices. An account whose equity reaches zero is
// closed for good.

export type Order =
  | { at: string; asset: string; side: 'buy'; dollars: number }
  | { at: string; asset: string; side: 'sell'; fraction: number }
  | { at: string; asset: string; side: 'short'; dollars: number }
  | { at: string; asset: string; side: 'cover'; fraction: number };

export interface Market {
  /** Period keys in ascending order ('YYYY-MM' or 'YYYY-MM-DD'). */
  periods: string[];
  /** Each asset's price at the end of each period; null when missing. */
  prices: Record<string, (number | null)[]>;
  /** Return on cash over each period, as a decimal; entry 0 is unused. */
  cashReturns: number[];
}

export interface Position {
  /** Negative for a short position. */
  units: number;
  /** Dollars paid for the units held; for a short, minus the proceeds. */
  cost: number;
  /** Index of the period the position was opened. */
  opened: number;
}

export interface Book {
  cash: number;
  positions: Record<string, Position>;
}

export interface AccountEvent {
  at: string;
  kind: 'margin_call' | 'closed';
  /** Positions closed by the event. */
  assets: string[];
}

export interface Run {
  /** Portfolio value at the end of each period, from start to end. */
  values: number[];
  /** Cash and positions after the last period. */
  book: Book;
  /** Each asset's latest known price at the last period. */
  prices: Record<string, number>;
  events: AccountEvent[];
  /** Index into `values` where equity reached zero; null if it never did. */
  closedAt: number | null;
  /** Long plus short positions at the end of each period, like `values`. */
  exposures: number[];
  /** Orders in the window that could not fill (rules or no price). */
  unfilled: Order[];
}

/** Long plus short positions may be at most this multiple of equity. */
export const MAX_EXPOSURE = 2;
/** Below this share of positions, equity triggers a margin call. */
export const MAINTENANCE = 0.25;

// Floating-point slack, in dollars, when comparing an order with cash.
const SLACK = 1e-6;

export function bookValue(book: Book, prices: Record<string, number>): number {
  let value = book.cash;
  for (const [asset, p] of Object.entries(book.positions)) {
    value += p.units * (prices[asset] ?? 0);
  }
  return value;
}

/** Long plus short positions, in dollars at the given prices. */
export function exposure(book: Book, prices: Record<string, number>): number {
  let total = 0;
  for (const [asset, p] of Object.entries(book.positions)) {
    total += Math.abs(p.units * (prices[asset] ?? 0));
  }
  return total;
}

const MARGIN_LIMIT =
  'That passes the margin limit: long plus short positions can be at most twice your equity.';

/**
 * Why an order cannot fill, in words for the student; null when it can.
 * `allowShort` gates new short sales only; covering is always allowed.
 */
export function orderError(
  book: Book,
  order: Order,
  prices: Record<string, number>,
  allowShort = true,
): string | null {
  const price = prices[order.asset];
  if (price === undefined || !(price > 0)) {
    return 'There is no price for this asset yet.';
  }
  const held = book.positions[order.asset];
  if (order.side === 'buy' || order.side === 'short') {
    if (order.side === 'short' && !allowShort) {
      return 'Turn on short sales to sell short.';
    }
    if (!(order.dollars > 0)) return 'Enter an amount above $0.';
    if (order.side === 'buy') {
      if (held && held.units < 0) {
        return 'You are short this asset. Buy to cover it first.';
      }
      if (order.dollars > book.cash + SLACK) return 'Not enough cash.';
    } else if (held && held.units > 0) {
      return 'You hold this asset. Sell it before selling it short.';
    }
    const after = exposure(book, prices) + order.dollars;
    if (after > MAX_EXPOSURE * bookValue(book, prices) + SLACK) {
      return MARGIN_LIMIT;
    }
    return null;
  }
  if (!(order.fraction > 0 && order.fraction <= 1)) {
    return 'Enter a share of the position from 1% to 100%.';
  }
  if (order.side === 'sell') {
    if (!held || held.units <= 0) {
      return held
        ? 'You are short this asset. Use buy to cover.'
        : 'You do not hold this asset.';
    }
    return null;
  }
  if (!held || held.units >= 0) {
    return 'You have no short position in this asset.';
  }
  if (-held.units * order.fraction * price > book.cash + SLACK) {
    return 'Not enough cash to buy back the shares. Sell something first.';
  }
  return null;
}

function fill(book: Book, order: Order, price: number, t: number): void {
  const held = book.positions[order.asset];
  if (order.side === 'buy' || order.side === 'short') {
    const sign = order.side === 'buy' ? 1 : -1;
    const dollars =
      order.side === 'buy' ? Math.min(order.dollars, book.cash) : order.dollars;
    book.cash -= sign * dollars;
    book.positions[order.asset] = {
      units: (held?.units ?? 0) + (sign * dollars) / price,
      cost: (held?.cost ?? 0) + sign * dollars,
      opened: held?.opened ?? t,
    };
    return;
  }
  // Selling a long position adds cash; covering a short one spends it.
  book.cash += held.units * order.fraction * price;
  if (order.fraction >= 1) {
    delete book.positions[order.asset];
  } else {
    held.units *= 1 - order.fraction;
    held.cost *= 1 - order.fraction;
  }
}

/**
 * Start with `startCash` at period `start`, then for each period through
 * `end`: grow cash by that period's cash return (from the second period),
 * check the margin, fill that period's orders at its prices in the order
 * given, and record the value. A missing price carries the last known one
 * forward. Orders outside the window or that cannot fill are skipped; stored
 * short sales are replayed whatever the page's short-sale setting.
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
  const exposures: number[] = [];
  const unfilled: Order[] = [];
  const events: AccountEvent[] = [];
  let closedAt: number | null = null;
  for (let t = 0; t <= end; t += 1) {
    for (const [asset, series] of Object.entries(market.prices)) {
      const p = series[t];
      if (p != null && p > 0) last[asset] = p;
    }
    if (t < start) continue;
    if (closedAt !== null) {
      values.push(0);
      exposures.push(0);
      unfilled.push(...(due.get(t) ?? []));
      continue;
    }
    if (t > start) book.cash *= 1 + market.cashReturns[t];

    const equity = bookValue(book, last);
    const shorted = Object.values(book.positions).some((p) => p.units < 0);
    if (shorted && equity < MAINTENANCE * exposure(book, last)) {
      const assets = Object.keys(book.positions);
      for (const asset of assets) {
        fill(
          book,
          { at: '', asset, side: 'sell', fraction: 1 },
          last[asset],
          t,
        );
      }
      events.push({ at: market.periods[t], kind: 'margin_call', assets });
    }
    if (bookValue(book, last) <= 0) {
      book.cash = 0;
      book.positions = {};
      events.push({ at: market.periods[t], kind: 'closed', assets: [] });
      closedAt = values.length;
      values.push(0);
      exposures.push(0);
      unfilled.push(...(due.get(t) ?? []));
      continue;
    }

    for (const order of due.get(t) ?? []) {
      if (orderError(book, order, last) === null) {
        fill(book, order, last[order.asset], t);
      } else {
        unfilled.push(order);
      }
    }
    values.push(bookValue(book, last));
    exposures.push(exposure(book, last));
  }
  return { values, book, prices: last, events, closedAt, exposures, unfilled };
}
