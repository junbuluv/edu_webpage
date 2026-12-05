// What the Lab saves in the visitor's browser (localStorage): the starting
// cash, the start period, for the replay the current month, and the orders.
// Prices are never saved; they come from the page. Pure and alias-free so
// `node --test` can run it. Anything that does not parse means a fresh
// start, never a crash.
import type { Order } from './portfolio.ts';

export const STARTING_CASH = 100_000;

export interface Save {
  v: 1;
  start: string;
  /** Replay only: the month the student has reached. */
  current?: string;
  cash: number;
  orders: Order[];
  /** The advanced option: new short sales allowed. */
  shorts?: boolean;
}

const MAX_ORDERS = 5000;

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const positive = (x: unknown): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x > 0;

function parseOrder(
  x: unknown,
  isPeriod: (key: string) => boolean,
): Order | null {
  if (!isObject(x)) return null;
  const { at, asset, side } = x;
  if (typeof at !== 'string' || !isPeriod(at)) return null;
  if (typeof asset !== 'string' || !/^[A-Za-z0-9.-]{1,20}$/.test(asset)) {
    return null;
  }
  if ((side === 'buy' || side === 'short') && positive(x.dollars)) {
    return { at, asset, side, dollars: x.dollars };
  }
  if (
    (side === 'sell' || side === 'cover') &&
    positive(x.fraction) &&
    x.fraction <= 1
  ) {
    return { at, asset, side, fraction: x.fraction };
  }
  return null;
}

/**
 * The saved portfolio, or null when `raw` is not one: wrong shape, a period
 * `isPeriod` rejects, an order before the start or after the current month,
 * or cash that is not a positive number.
 */
export function parseSave(
  raw: unknown,
  isPeriod: (key: string) => boolean,
): Save | null {
  if (!isObject(raw) || raw.v !== 1) return null;
  const { start, current, cash, orders, shorts } = raw;
  if (shorts !== undefined && typeof shorts !== 'boolean') return null;
  if (typeof start !== 'string' || !isPeriod(start)) return null;
  if (
    current !== undefined &&
    (typeof current !== 'string' || !isPeriod(current) || current < start)
  ) {
    return null;
  }
  if (!positive(cash) || cash > 1e9) return null;
  if (!Array.isArray(orders) || orders.length > MAX_ORDERS) return null;
  const parsed: Order[] = [];
  for (const x of orders) {
    const order = parseOrder(x, isPeriod);
    if (!order || order.at < start) return null;
    if (current !== undefined && order.at > current) return null;
    parsed.push(order);
  }
  return {
    v: 1,
    start,
    ...(current !== undefined ? { current } : {}),
    cash,
    orders: parsed,
    ...(shorts !== undefined ? { shorts } : {}),
  };
}
