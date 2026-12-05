// Market for the Lab's "Trade through history" page: Ken French monthly
// returns (replay.json, built by scripts/lab/replay-data.ts) turned into
// price levels the trading engine can use. Pure and alias-free so
// `node --test` can run it.
import type { Market } from './portfolio.ts';

export interface ReplayData {
  start: string;
  /** One-month T-bill return, percent per month. */
  rf: number[];
  assets: { id: string; name: string; returns: number[] }[];
}

export const BENCHMARK_ID = 'market';

/** `n` month keys ('YYYY-MM') from `start` on. */
export function monthKeys(start: string, n: number): string[] {
  const [y0, m0] = start.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const m = m0 - 1 + i;
    return `${y0 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
  });
}

/** Level at the end of each month of $100 invested before the first one. */
export function levels(returnsPct: number[]): number[] {
  let level = 100;
  return returnsPct.map((r) => (level *= 1 + r / 100));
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

/** '2000-01' as 'Jan 2000'. */
export function monthLabel(key: string): string {
  const [y, m] = key.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

export function replayMarket(data: ReplayData): Market {
  return {
    periods: monthKeys(data.start, data.rf.length),
    prices: Object.fromEntries(
      data.assets.map((a) => [a.id, levels(a.returns)]),
    ),
    cashReturns: data.rf.map((r) => r / 100),
  };
}
