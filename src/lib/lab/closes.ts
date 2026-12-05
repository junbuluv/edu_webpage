// End-of-day prices for the Lab's "Trade today's market" page: turning the
// price source's answers into stored rows, rescaling stored rows for stock
// splits, choosing which days to fetch, and shaping the rows for the trading
// engine. Pure and alias-free so `node --test` can run it.
//
// A stored row is one trading day: { day, closes: { SYMBOL: close } }. Closes
// are stored as traded that day and multiplied down when a later split
// happens, so the whole history is always on today's share basis.
import type { Market } from './portfolio.ts';

export type Closes = Record<string, number>;
export interface DayRow {
  day: string;
  closes: Closes;
}
export interface Split {
  symbol: string;
  /** First day traded on the new share basis. */
  day: string;
  /** Multiply earlier closes by this: old shares / new shares. */
  factor: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** The calendar date in New York (the US market's clock), 'YYYY-MM-DD'. */
export function newYorkDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** `day` moved by `n` calendar days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const isWeekday = (day: string) =>
  ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

/**
 * Weekdays to fetch, oldest first: those after `last` (the newest stored
 * day) and before `today`, or, with nothing stored, the `backfill` weekdays
 * before today. At most `limit`. Holidays are included; the source returns
 * nothing for them.
 */
export function daysToFetch(
  last: string | null,
  today: string,
  backfill: number,
  limit: number,
): string[] {
  let from = last ? addDays(last, 1) : today;
  if (!last) {
    for (let n = 0; n < backfill; ) {
      from = addDays(from, -1);
      if (isWeekday(from)) n += 1;
    }
  }
  const out: string[] = [];
  for (let d = from; d < today && out.length < limit; d = addDays(d, 1)) {
    if (isWeekday(d)) out.push(d);
  }
  return out;
}

/**
 * Closes of the listed symbols from a daily market summary answer
 * ({ results: [{ T: symbol, c: close }, ...] }). An answer with no results
 * (a holiday) gives {}; one of the wrong shape gives null.
 */
export function pickCloses(json: unknown, symbols: Set<string>): Closes | null {
  if (!isObject(json)) return null;
  if (json.results === undefined && json.resultsCount === 0) return {};
  if (!Array.isArray(json.results)) return null;
  const out: Closes = {};
  for (const r of json.results) {
    if (!isObject(r) || typeof r.T !== 'string' || !symbols.has(r.T)) continue;
    if (typeof r.c === 'number' && Number.isFinite(r.c) && r.c > 0) {
      out[r.T] = r.c;
    }
  }
  return out;
}

/** Splits of the listed symbols from a splits answer; null on a bad shape. */
export function pickSplits(
  json: unknown,
  symbols: Set<string>,
): Split[] | null {
  if (!isObject(json)) return null;
  if (json.results === undefined) return [];
  if (!Array.isArray(json.results)) return null;
  const out: Split[] = [];
  for (const r of json.results) {
    if (!isObject(r)) return null;
    const { ticker, execution_date, split_from, split_to } = r;
    if (typeof ticker !== 'string' || !symbols.has(ticker)) continue;
    if (
      typeof execution_date !== 'string' ||
      !DAY.test(execution_date) ||
      typeof split_from !== 'number' ||
      typeof split_to !== 'number' ||
      !(split_from > 0) ||
      !(split_to > 0)
    ) {
      return null;
    }
    out.push({
      symbol: ticker,
      day: execution_date,
      factor: split_from / split_to,
    });
  }
  return out;
}

/** The stored rows a split changes, rescaled: earlier days holding the symbol. */
export function applySplit(rows: DayRow[], split: Split): DayRow[] {
  return rows
    .filter((r) => r.day < split.day && split.symbol in r.closes)
    .map((r) => ({
      day: r.day,
      closes: {
        ...r.closes,
        [split.symbol]: r.closes[split.symbol] * split.factor,
      },
    }));
}

export interface PriceTable {
  days: string[];
  closes: Record<string, (number | null)[]>;
}

/** Rows (any order) as one series per symbol over the sorted days. */
export function toTable(rows: DayRow[], symbols: string[]): PriceTable {
  const sorted = [...rows].sort((a, b) => (a.day < b.day ? -1 : 1));
  return {
    days: sorted.map((r) => r.day),
    closes: Object.fromEntries(
      symbols.map((s) => [s, sorted.map((r) => r.closes[s] ?? null)]),
    ),
  };
}

/** The trading engine's view: cash earns nothing on this page. */
export function todayMarket(table: PriceTable): Market {
  return {
    periods: table.days,
    prices: table.closes,
    cashReturns: table.days.map(() => 0),
  };
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** '2026-12-04' as 'Dec 4, 2026'. */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}
