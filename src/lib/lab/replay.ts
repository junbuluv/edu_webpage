// Market for the Lab's "Trade through history" page: Ken French monthly
// returns (replay.json, built by scripts/lab/replay-data.ts) turned into
// price levels the trading engine can use. Pure and alias-free so
// `node --test` can run it.
import type { FactorSeries } from './factors.ts';
import type { Market } from './portfolio.ts';

export interface ReplayData {
  start: string;
  /** One-month T-bill return, percent per month. */
  rf: number[];
  assets: { id: string; name: string; returns: number[] }[];
  /** Fama-French factor returns, percent per month, each from its start. */
  factors: {
    ff3: { start: string; mktRf: number[]; smb: number[]; hml: number[] };
    ff5: {
      start: string;
      mktRf: number[];
      smb: number[];
      hml: number[];
      rmw: number[];
      cma: number[];
    };
  };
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

/** The factor returns as decimals on the replay's months; null before a file starts. */
export function replayFactors(data: ReplayData): FactorSeries {
  const months = monthKeys(data.start, data.rf.length);
  const on = (start: string, pct: number[]) => {
    const offset = months.indexOf(start);
    return months.map((_, t) =>
      t >= offset && t - offset < pct.length ? pct[t - offset] / 100 : null,
    );
  };
  const { ff3, ff5 } = data.factors;
  return {
    mktRf3: on(ff3.start, ff3.mktRf),
    smb3: on(ff3.start, ff3.smb),
    hml3: on(ff3.start, ff3.hml),
    mktRf5: on(ff5.start, ff5.mktRf),
    smb5: on(ff5.start, ff5.smb),
    hml5: on(ff5.start, ff5.hml),
    rmw: on(ff5.start, ff5.rmw),
    cma: on(ff5.start, ff5.cma),
    rf: data.rf.map((r) => r / 100),
  };
}
