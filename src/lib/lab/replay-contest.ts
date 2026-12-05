// History replay challenges: a class contest on a stretch of real history
// whose dates stay hidden until each student reaches the end. Builds the
// challenge's market from replay.json with masked periods ("M000", "M001",
// ...) and every price rebased to 100 at the start, and cuts it at a
// student's progress so the browser never receives a month not yet reached.
// Pure and alias-free so `node --test` can run it.
import type { FactorSeries } from './factors.ts';
import type { Market } from './portfolio.ts';
import {
  monthKeys,
  monthLabel,
  replayFactors,
  replayMarket,
  type ReplayData,
} from './replay.ts';

export const REPLAY_LENGTHS = [12, 24, 36, 60] as const;
export const REPLAY_PERIODS_PER_YEAR = 12;
export const REPLAY_MIN_MONTHS = 12;

/** The masked key of month `i` of a challenge (0 is the starting point). */
export const monthKey = (i: number) => `M${String(i).padStart(3, '0')}`;

/** "Month 5" for "M005". */
export const challengeLabel = (key: string) => `Month ${Number(key.slice(1))}`;

export interface Challenge {
  /** Masked periods M000 to M(N), prices rebased to 100 at M000. */
  market: Market;
  factors: FactorSeries;
  /** The real months the returns cover, revealed at the end. */
  from: string;
  to: string;
}

/**
 * The challenge covering `months` monthly returns from `first` (YYYY-MM)
 * on: the student starts with cash at the end of the month before. Null
 * when the data do not cover that stretch.
 */
export function challengeFor(
  data: ReplayData,
  first: string,
  months: number,
): Challenge | null {
  const keys = monthKeys(data.start, data.rf.length);
  const f = keys.indexOf(first);
  if (f < 1 || f + months - 1 >= keys.length) return null;
  const base = f - 1;
  const span = (xs: (number | null)[]) => xs.slice(base, base + months + 1);
  const full = replayMarket(data);
  const factors = replayFactors(data);
  return {
    market: {
      periods: Array.from({ length: months + 1 }, (_, i) => monthKey(i)),
      prices: Object.fromEntries(
        Object.entries(full.prices).map(([id, series]) => {
          const s = span(series);
          const p0 = s[0]!;
          return [id, s.map((p) => (p === null ? null : (p / p0) * 100))];
        }),
      ),
      cashReturns: span(full.cashReturns) as number[],
    },
    factors: Object.fromEntries(
      Object.entries(factors).map(([k, v]) => [k, span(v)]),
    ) as FactorSeries,
    from: monthLabel(keys[f]),
    to: monthLabel(keys[f + months - 1]),
  };
}

/** The months a student has reached: periods 0 to `progress`, nothing later. */
export function revealUpTo(
  c: Pick<Challenge, 'market' | 'factors'>,
  progress: number,
): { market: Market; factors: FactorSeries } {
  const n = Math.max(0, Math.min(progress, c.market.periods.length - 1)) + 1;
  return {
    market: {
      periods: c.market.periods.slice(0, n),
      prices: Object.fromEntries(
        Object.entries(c.market.prices).map(([k, v]) => [k, v.slice(0, n)]),
      ),
      cashReturns: c.market.cashReturns.slice(0, n),
    },
    factors: Object.fromEntries(
      Object.entries(c.factors).map(([k, v]) => [k, v.slice(0, n)]),
    ) as FactorSeries,
  };
}

/** New progress after asking to move `step` months on, or why not. */
export function advance(
  progress: number,
  months: number,
  step: number,
): { progress: number } | { error: string } {
  if (step !== 1 && step !== 12)
    return { error: 'Move one month or one year.' };
  if (progress >= months) return { error: 'You have reached the last month.' };
  return { progress: Math.min(months, progress + step) };
}

/** Why an instructor's choice of stretch cannot be used; null when it can. */
export function challengeError(
  data: ReplayData,
  first: string,
  months: number,
): 'replay_period' | null {
  if (!(REPLAY_LENGTHS as readonly number[]).includes(months)) {
    return 'replay_period';
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(first)) return 'replay_period';
  return challengeFor(data, first, months) ? null : 'replay_period';
}
