// Performance statistics for a Lab portfolio, against a benchmark. Pure and
// alias-free so `node --test` can run it. Inputs are levels (portfolio
// values, benchmark prices) at the end of each period; returns are simple
// period-over-period changes. All results are decimals (0.05 = 5%).
import { ols } from '../factors/ols.ts';

export interface Metrics {
  /** Number of period returns the statistics use. */
  returns: number;
  totalReturn: number;
  benchmarkReturn: number;
  /** Largest fall from a previous peak, as a positive share. */
  maxDrawdown: number;
  /** The rest need at least `minReturns` returns; null before that. */
  annualReturn: number | null;
  volatility: number | null;
  sharpe: number | null;
  beta: number | null;
  /** Average return beyond what beta predicts, per year (CAPM alpha). */
  alpha: number | null;
}

export function returnsOf(levels: number[]): number[] {
  return levels.slice(1).map((v, i) => v / levels[i] - 1);
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Sample standard deviation (divides by n - 1). */
export function stdev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

export function maxDrawdown(levels: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const v of levels) {
    peak = Math.max(peak, v);
    worst = Math.max(worst, 1 - v / peak);
  }
  return worst;
}

/**
 * `cashReturns[i]` is the risk-free return over period i, aligned with the
 * levels (entry 0 unused). Annualizing multiplies by `periodsPerYear` (12 for
 * months, 252 for trading days), or its square root for volatility and the
 * Sharpe ratio.
 */
export function metrics(
  values: number[],
  benchmark: number[],
  cashReturns: number[],
  periodsPerYear: number,
  minReturns: number,
): Metrics {
  const rp = returnsOf(values);
  const rb = returnsOf(benchmark);
  const rf = cashReturns.slice(1, values.length);
  const n = rp.length;
  const base = {
    returns: n,
    totalReturn: values[n] / values[0] - 1,
    benchmarkReturn: benchmark[n] / benchmark[0] - 1,
    maxDrawdown: maxDrawdown(values),
  };
  if (n < Math.max(minReturns, 3)) {
    return {
      ...base,
      annualReturn: null,
      volatility: null,
      sharpe: null,
      beta: null,
      alpha: null,
    };
  }

  const excessP = rp.map((r, i) => r - rf[i]);
  const excessB = rb.map((r, i) => r - rf[i]);
  const sdExcess = stdev(excessP);
  let beta: number | null = null;
  let alpha: number | null = null;
  try {
    const fit = ols(excessP, [excessB]);
    alpha = fit.coef[0] * periodsPerYear;
    beta = fit.coef[1];
  } catch {
    // A benchmark that never moves has no beta.
  }
  return {
    ...base,
    annualReturn: (1 + base.totalReturn) ** (periodsPerYear / n) - 1,
    volatility: stdev(rp) * Math.sqrt(periodsPerYear),
    sharpe:
      sdExcess > 1e-12
        ? (mean(excessP) / sdExcess) * Math.sqrt(periodsPerYear)
        : null,
    beta,
    alpha,
  };
}
