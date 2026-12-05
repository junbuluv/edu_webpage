// The class review after a Finance Lab contest: how the entries compare
// with the benchmark, where they sit on risk and beta, and how they compare
// with portfolios picked at random, which shows how much of a ranking luck
// alone could produce. Pure and alias-free so `node --test` can run it.
import { mulberry32 } from '../cases/random.ts';
import { metrics } from './metrics.ts';
import type { Market } from './portfolio.ts';

export const RANDOM_COUNT = 1000;
export const RANDOM_SIZE = 10;

/** A stable 32-bit seed from text (FNV-1a), so a contest always draws the same portfolios. */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * `count` portfolios of `size` assets drawn at random (no repeats) from the
 * listed ones with a price on the first day: equal dollar amounts bought at
 * the close of period `start` and held to `end`. Returns each one's total
 * return and Sharpe ratio (per year, over `rf`), sorted.
 */
export function randomPortfolios(
  market: Market,
  start: number,
  end: number,
  symbols: string[],
  rf: number[],
  count: number,
  size: number,
  seed: number,
  periodsPerYear = 252,
): { totalReturn: number[]; sharpe: number[] } {
  // Each asset's price relative to the first day, missing prices carried.
  const levels: number[][] = [];
  for (const s of symbols) {
    const series = market.prices[s] ?? [];
    let last = series[start];
    if (last == null || !(last > 0)) continue;
    const first = last;
    const row: number[] = [];
    for (let t = start; t <= end; t += 1) {
      last = series[t] ?? last;
      row.push(last / first);
    }
    levels.push(row);
  }
  const k = Math.min(size, levels.length);
  const rand = mulberry32(seed);
  const totalReturn: number[] = [];
  const sharpe: number[] = [];
  const cash = rf.slice(start, end + 1);
  for (let n = 0; n < count && k > 0; n += 1) {
    // A partial Fisher-Yates shuffle picks k distinct assets.
    const pool = levels.map((_, i) => i);
    for (let i = 0; i < k; i += 1) {
      const j = i + Math.floor(rand() * (pool.length - i));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const values = levels[0].map(
      (_, t) => pool.slice(0, k).reduce((s, i) => s + levels[i][t], 0) / k,
    );
    const m = metrics(values, values, cash, periodsPerYear, 3);
    totalReturn.push(m.totalReturn);
    if (m.sharpe !== null) sharpe.push(m.sharpe);
  }
  const up = (a: number, b: number) => a - b;
  return { totalReturn: totalReturn.sort(up), sharpe: sharpe.sort(up) };
}

/** Share of `sorted` strictly below `value`, from 0 to 1. */
export function percentileOf(sorted: number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return sorted.length === 0 ? 0 : lo / sorted.length;
}

/** The value at share `q` of `sorted` (nearest rank). */
export function quantile(sorted: number[], q: number): number {
  const i = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(q * sorted.length) - 1),
  );
  return sorted[i];
}

/** Equal-width bins over `sorted`, for a histogram. */
export function histogram(
  sorted: number[],
  bins: number,
): { from: number; to: number; count: number }[] {
  if (sorted.length === 0) return [];
  const lo = sorted[0];
  const width = (sorted[sorted.length - 1] - lo) / bins || 1;
  const out = Array.from({ length: bins }, (_, i) => ({
    from: lo + i * width,
    to: lo + (i + 1) * width,
    count: 0,
  }));
  for (const v of sorted) {
    out[Math.min(bins - 1, Math.floor((v - lo) / width))].count += 1;
  }
  return out;
}

/** Growth of $1 at the risk-free rate over the periods after `start`. */
export function compoundRf(rf: number[], start: number, end: number): number {
  let g = 1;
  for (let t = start + 1; t <= end; t += 1) g *= 1 + rf[t];
  return g - 1;
}
