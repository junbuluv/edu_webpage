// Class contests in the Finance Lab: everyone in a class starts with the
// same cash on the same day, trades the today's-market list until the end
// day, and is ranked by Sharpe ratio. Pure and alias-free so `node --test`
// can run it; the server routes supply the database rows and prices.
//
// Fairness rules, applied on the server:
// - An order fills at the close of the first trading day that ends after it
//   was placed, never at a close the student has already seen.
// - Standings are recomputed from each entry's order log with the trading
//   engine; nothing a browser reports is trusted.
// - Ranks start after MIN_DAYS trading days, and only for entries that kept
//   on average at least MIN_INVESTED of equity in positions (the Sharpe ratio
//   ignores how much is invested, so an almost-all-cash entry could top it).
import { metrics, returnsOf } from './metrics.ts';
import { factorFits, riskFree, type FactorSeries } from './factors.ts';
import {
  orderError,
  simulate,
  type Market,
  type Order,
  type Run,
} from './portfolio.ts';

export const STARTING_CASH = 100_000;
export const MIN_DAYS = 10;
export const MIN_INVESTED = 0.5;
export const MAX_ORDERS = 500;

export interface Contest {
  startsOn: string;
  endsOn: string;
  shortsAllowed: boolean;
  closedAt: string | null;
}

export type Phase = 'upcoming' | 'running' | 'ended';

/** Where a contest stands on `today` (a New York date). */
export function phaseOf(c: Contest, today: string): Phase {
  if (c.closedAt !== null || today > c.endsOn) return 'ended';
  return today < c.startsOn ? 'upcoming' : 'running';
}

/** Messages for the error codes the contest pages and routes use. */
export const MESSAGES = {
  not_enrolled: 'Only students enrolled in this class can join.',
  ended: 'This contest has ended.',
  joining_closed: 'Joining closed when the contest started.',
  already_joined: 'You have already joined this contest.',
  nickname_length: 'Use a nickname of 3 to 24 characters.',
  nickname_spaces: 'Remove spaces at the start or end of the nickname.',
  nickname_chars:
    'Use letters, digits, spaces, dots, dashes or underscores in the nickname.',
  nickname_taken: 'Another player in this contest already uses that nickname.',
  title: 'Give the contest a title of 1 to 80 characters.',
  dates: 'Pick a start day from today on and an end day after it.',
  replay_period:
    'Pick a start month and a length of 12, 24, 36 or 60 months that the history data cover.',
  not_found: 'That contest does not exist.',
  forbidden: 'You cannot manage contests for that class.',
  invalid_input: 'Something in the form was missing or wrong.',
  failed: 'Something went wrong. Try again.',
} as const;
export type MessageCode = keyof typeof MESSAGES;

export function isMessageCode(x: string | null): x is MessageCode {
  return x !== null && Object.hasOwn(MESSAGES, x);
}

/** Joining stays open through the start day. */
export function joinError(
  c: Contest,
  today: string,
  enrolled: boolean,
): MessageCode | null {
  if (!enrolled) return 'not_enrolled';
  if (phaseOf(c, today) === 'ended') return 'ended';
  if (today > c.startsOn) return 'joining_closed';
  return null;
}

/** Why a nickname is not allowed; null when it is. */
export function nicknameError(nickname: string): MessageCode | null {
  if (nickname !== nickname.trim()) return 'nickname_spaces';
  if (nickname.length < 3 || nickname.length > 24) return 'nickname_length';
  if (!/^[A-Za-z0-9 ._-]+$/.test(nickname)) return 'nickname_chars';
  return null;
}

/** Checks for a new contest from the instructor's form. */
export function contestFormError(
  title: string,
  startsOn: string,
  endsOn: string,
  today: string,
): MessageCode | null {
  if (title.trim().length < 1 || title.length > 80) return 'title';
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(startsOn) || !day.test(endsOn)) return 'dates';
  if (startsOn < today || endsOn <= startsOn) return 'dates';
  return null;
}

/** A contest order as stored: the engine order minus its fill day. */
export type StoredOrder = (
  | { asset: string; side: 'buy' | 'short'; dollars: number }
  | { asset: string; side: 'sell' | 'cover'; fraction: number }
) & {
  /** When the student placed it. */
  placedAt: string;
  /** It fills at the close of the first trading day on or after this. */
  notBefore: string;
};

/**
 * The first New York date whose close is still to come at `now`: today
 * before the 4:00 pm close, else tomorrow (weekends and holidays roll on to
 * the next trading day when the order is matched to stored closes).
 */
export function notBeforeDay(now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  if (Number(parts.hour) < 16) return day;
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A history replay challenge's masked month: "M000", "M001", ... */
const MONTH_KEY = /^M\d{3}$/;

/** A stored order list from the database, or null if any entry is malformed. */
export function parseStoredOrders(raw: unknown): StoredOrder[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ORDERS) return null;
  const out: StoredOrder[] = [];
  for (const x of raw) {
    if (!isObject(x)) return null;
    const { asset, side, placedAt, notBefore } = x;
    if (typeof asset !== 'string' || !/^[A-Z0-9.]{1,10}$/.test(asset)) {
      return null;
    }
    if (typeof placedAt !== 'string' || Number.isNaN(Date.parse(placedAt))) {
      return null;
    }
    if (
      typeof notBefore !== 'string' ||
      !(DAY.test(notBefore) || MONTH_KEY.test(notBefore))
    ) {
      return null;
    }
    const amount = side === 'buy' || side === 'short' ? x.dollars : x.fraction;
    if (typeof amount !== 'number' || !(amount > 0)) return null;
    if (side === 'buy' || side === 'short') {
      out.push({ asset, side, dollars: amount, placedAt, notBefore });
    } else if ((side === 'sell' || side === 'cover') && amount <= 1) {
      out.push({ asset, side, fraction: amount, placedAt, notBefore });
    } else {
      return null;
    }
  }
  return out;
}

/** The engine order for a stored one, filled on `at`. */
function toOrder(o: StoredOrder, at: string): Order {
  return 'dollars' in o
    ? { at, asset: o.asset, side: o.side, dollars: o.dollars }
    : { at, asset: o.asset, side: o.side, fraction: o.fraction };
}

/**
 * Match each stored order to the first stored trading day on or after its
 * `notBefore` (and not before the contest's first day, index `start`).
 * Orders with no such day yet are pending.
 */
export function resolveOrders(
  orders: StoredOrder[],
  periods: string[],
  start: number,
): { filled: Order[]; pending: StoredOrder[] } {
  const filled: Order[] = [];
  const pending: StoredOrder[] = [];
  for (const o of orders) {
    const i = periods.findIndex((d, j) => j >= start && d >= o.notBefore);
    if (i < 0) pending.push(o);
    else filled.push(toOrder(o, periods[i]));
  }
  return { filled, pending };
}

/** Index of the contest's first and last stored days; null before it starts. */
export function contestWindow(
  c: Contest,
  periods: string[],
): { start: number; end: number } | null {
  const start = periods.findIndex((d) => d >= c.startsOn);
  if (start < 0) return null;
  let end = start;
  while (end + 1 < periods.length && periods[end + 1] <= c.endsOn) end += 1;
  return { start, end };
}

/**
 * Why a new order cannot be accepted, checked against the book as it would
 * be after every pending order, at the latest prices; null when it can.
 */
export function newOrderError(
  c: Contest,
  market: Market,
  orders: StoredOrder[],
  order: StoredOrder,
): string | null {
  if (orders.length >= MAX_ORDERS) return 'This entry has too many orders.';
  if (order.side === 'short' && !c.shortsAllowed) {
    return 'This contest does not allow short sales.';
  }
  if (order.notBefore > c.endsOn) {
    return 'The contest ends before this order could fill.';
  }
  if (market.periods.length === 0) return 'There are no prices yet.';
  // Pending orders (and the new one) fill on an extra period that repeats
  // the latest prices, so the check sees the book they would leave.
  const latest = market.periods.length - 1;
  const ahead = '9999-12-31';
  const projected: Market = {
    periods: [...market.periods, ahead],
    prices: Object.fromEntries(
      Object.entries(market.prices).map(([k, v]) => [k, [...v, null]]),
    ),
    cashReturns: [...market.cashReturns, 0],
  };
  const window = contestWindow(c, market.periods);
  const start = window ? window.start : latest + 1;
  const { filled, pending } = resolveOrders(orders, market.periods, start);
  const run = simulate(projected, STARTING_CASH, start, latest + 1, [
    ...filled,
    ...pending.map((o) => toOrder(o, ahead)),
  ]);
  return orderError(
    run.book,
    toOrder(order, ahead),
    run.prices,
    c.shortsAllowed,
  );
}

export interface EntryInput {
  userId: string;
  nickname: string;
  orders: StoredOrder[];
}

export interface Standing {
  userId: string;
  nickname: string;
  value: number;
  totalReturn: number;
  /** Return minus the benchmark's over the same days. */
  vsBenchmark: number;
  volatility: number | null;
  sharpe: number | null;
  /** Against the benchmark, from daily returns. */
  beta: number | null;
  maxDrawdown: number;
  alpha3: number | null;
  tAlpha3: number | null;
  /** Average share of equity in positions over the contest. */
  invested: number;
  rank: number | null;
  status: 'ranked' | 'too_early' | 'under_invested' | 'closed';
}

/**
 * Every entry's results, best first: ranked by Sharpe, then the rest by
 * return. Daily by default; a history replay passes 12 periods a year and a
 * 12-month minimum.
 */
export function standings(
  c: Contest,
  market: Market,
  factors: FactorSeries | null,
  benchmark: string,
  entries: EntryInput[],
  opts: { periodsPerYear?: number; minPeriods?: number } = {},
): Standing[] {
  const perYear = opts.periodsPerYear ?? 252;
  const minPeriods = opts.minPeriods ?? MIN_DAYS;
  const window = contestWindow(c, market.periods);
  if (!window) return [];
  const { start, end } = window;
  const rf = riskFree(factors, market.cashReturns);
  const bench = simulate(market, STARTING_CASH, start, end, [
    {
      at: market.periods[start],
      asset: benchmark,
      side: 'buy',
      dollars: STARTING_CASH,
    },
  ]);
  const days = end - start;

  const rows = entries.map((e): Standing => {
    const { filled } = resolveOrders(e.orders, market.periods, start);
    const run: Run = simulate(market, STARTING_CASH, start, end, filled);
    const last = run.closedAt ?? run.values.length - 1;
    const values = run.values.slice(0, last + 1);
    const m = metrics(
      values,
      bench.values.slice(0, last + 1),
      rf.slice(start, start + last + 1),
      perYear,
      minPeriods,
    );
    const invested =
      values.reduce((s, v, i) => s + (v > 0 ? run.exposures[i] / v : 0), 0) /
      values.length;
    const ff3 = factors
      ? factorFits(
          returnsOf(values),
          factors,
          start + 1,
          perYear,
          minPeriods,
        ).find((f) => f.id === 'ff3')
      : null;
    const status: Standing['status'] =
      run.closedAt !== null
        ? 'closed'
        : days < minPeriods
          ? 'too_early'
          : invested < MIN_INVESTED || m.sharpe === null
            ? 'under_invested'
            : 'ranked';
    return {
      userId: e.userId,
      nickname: e.nickname,
      value: run.values.at(-1)!,
      totalReturn: m.totalReturn,
      vsBenchmark: m.totalReturn - m.benchmarkReturn,
      volatility: m.volatility,
      sharpe: m.sharpe,
      beta: m.beta,
      maxDrawdown: m.maxDrawdown,
      alpha3: ff3?.alpha ?? null,
      tAlpha3: ff3?.tAlpha ?? null,
      invested,
      rank: null,
      status,
    };
  });

  const ranked = rows
    .filter((r) => r.status === 'ranked')
    .sort((a, b) => b.sharpe! - a.sharpe! || b.totalReturn - a.totalReturn);
  ranked.forEach((r, i) => (r.rank = i + 1));
  const rest = rows
    .filter((r) => r.status !== 'ranked')
    .sort((a, b) => b.totalReturn - a.totalReturn);
  return [...ranked, ...rest];
}

/**
 * Whether a viewer may see other entries' results. In a history replay a
 * classmate's numbers would reveal months the viewer has not reached, so
 * they stay hidden until the viewer finishes or the challenge ends; staff
 * always see them, and a today's-market contest has no future to give away.
 */
export function canSeeResults(
  kind: 'today' | 'replay',
  phase: Phase,
  staff: boolean,
  viewerFinished: boolean,
): boolean {
  return kind === 'today' || staff || phase === 'ended' || viewerFinished;
}
