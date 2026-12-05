// Factor-model statistics for the Lab: alpha under the 1-factor (CAPM),
// Fama-French 3-factor and 5-factor models, for a portfolio and for each
// holding, plus a holding's own return, volatility and Sharpe ratio. Pure and
// alias-free so `node --test` can run it.
//
// Factor returns come from the Ken French Data Library: monthly on the
// history page, daily on the today's-market page. The 3- and 5-factor files
// build their market factor slightly differently, so each model uses its own
// file's series. The library publishes a couple of months late; periods
// without factor data are left out of the regressions.
import { ols } from '../factors/ols.ts';
import { stdev } from './metrics.ts';

export type FactorName =
  | 'mktRf3'
  | 'smb3'
  | 'hml3'
  | 'mktRf5'
  | 'smb5'
  | 'hml5'
  | 'rmw'
  | 'cma';

/**
 * Factor returns and the one-month T-bill return over each period, as
 * decimals, aligned with a market's periods; null where not published.
 */
export type FactorSeries = Record<FactorName | 'rf', (number | null)[]>;

export const MODELS: {
  id: 'capm' | 'ff3' | 'ff5';
  name: string;
  factors: { key: FactorName; label: string }[];
}[] = [
  {
    id: 'capm',
    name: '1-factor (CAPM)',
    factors: [{ key: 'mktRf3', label: 'Market' }],
  },
  {
    id: 'ff3',
    name: 'Fama-French 3-factor',
    factors: [
      { key: 'mktRf3', label: 'Market' },
      { key: 'smb3', label: 'Size (SMB)' },
      { key: 'hml3', label: 'Value (HML)' },
    ],
  },
  {
    id: 'ff5',
    name: 'Fama-French 5-factor',
    factors: [
      { key: 'mktRf5', label: 'Market' },
      { key: 'smb5', label: 'Size (SMB)' },
      { key: 'hml5', label: 'Value (HML)' },
      { key: 'rmw', label: 'Profitability (RMW)' },
      { key: 'cma', label: 'Investment (CMA)' },
    ],
  },
];

export interface ModelFit {
  id: 'capm' | 'ff3' | 'ff5';
  name: string;
  /** Periods used: those with every factor published. */
  n: number;
  /** The rest are null when n is too small to fit. */
  alpha: number | null;
  tAlpha: number | null;
  loadings: { label: string; value: number }[] | null;
  r2: number | null;
}

/**
 * Fit each model to `returns`, where `returns[i]` is the return over period
 * `first + i` of the factor series. The dependent variable is the return
 * minus the T-bill rate; alpha is the intercept times `periodsPerYear`. A
 * model needs at least `minObs` periods (and a few more than its factors).
 */
export function factorFits(
  returns: number[],
  factors: FactorSeries,
  first: number,
  periodsPerYear: number,
  minObs: number,
): ModelFit[] {
  return MODELS.map(({ id, name, factors: used }) => {
    const y: number[] = [];
    const xs: number[][] = used.map(() => []);
    returns.forEach((r, i) => {
      const t = first + i;
      const rf = factors.rf[t];
      const row = used.map((f) => factors[f.key][t]);
      if (rf == null || row.some((v) => v == null)) return;
      y.push(r - rf);
      row.forEach((v, j) => xs[j].push(v as number));
    });
    const none = { id, name, n: y.length, alpha: null, tAlpha: null };
    if (y.length < Math.max(minObs, used.length + 3)) {
      return { ...none, loadings: null, r2: null };
    }
    try {
      const fit = ols(y, xs);
      return {
        id,
        name,
        n: fit.n,
        alpha: fit.coef[0] * periodsPerYear,
        tAlpha: fit.t[0],
        loadings: used.map((f, j) => ({
          label: f.label,
          value: fit.coef[j + 1],
        })),
        r2: fit.r2,
      };
    } catch {
      return { ...none, loadings: null, r2: null };
    }
  });
}

/** The T-bill rate where the factor file has it, else the page's cash rate. */
export function riskFree(
  factors: FactorSeries | null,
  cashReturns: number[],
): number[] {
  return cashReturns.map((c, i) => factors?.rf[i] ?? c);
}

export interface HoldingStats {
  /** Period returns used. */
  periods: number;
  totalReturn: number;
  volatility: number | null;
  sharpe: number | null;
  fits: ModelFit[];
}

/**
 * One asset's statistics over the periods it has been held: from the close
 * of period `opened` to the close of period `end`. Missing prices carry the
 * last one forward. `rf` is the risk-free return per period (entry i covers
 * period i).
 */
export function holdingStats(
  prices: (number | null)[],
  opened: number,
  end: number,
  rf: number[],
  factors: FactorSeries | null,
  periodsPerYear: number,
  minObs: number,
): HoldingStats {
  let last: number | null = null;
  for (let t = 0; t <= opened; t += 1) last = prices[t] ?? last;
  const first = last ?? NaN;
  const returns: number[] = [];
  for (let t = opened + 1; t <= end; t += 1) {
    const p: number = prices[t] ?? (last as number);
    returns.push(p / (last as number) - 1);
    last = p;
  }
  const n = returns.length;
  const enough = n >= Math.max(minObs, 3);
  const excess = returns.map((r, i) => r - rf[opened + 1 + i]);
  const sdExcess = enough ? stdev(excess) : 0;
  return {
    periods: n,
    totalReturn: (last as number) / first - 1,
    volatility: enough ? stdev(returns) * Math.sqrt(periodsPerYear) : null,
    sharpe:
      enough && sdExcess > 1e-12
        ? (excess.reduce((s, x) => s + x, 0) / n / sdExcess) *
          Math.sqrt(periodsPerYear)
        : null,
    fits: factors
      ? factorFits(returns, factors, opened + 1, periodsPerYear, minObs)
      : [],
  };
}
