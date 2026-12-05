// Server-side standings for either kind of class contest, so the contest
// page, the CSV export and the review agree. Today's market uses the stored
// daily closes; a history replay uses its hidden stretch of replay.json and
// ranks only students who reached the last month.
import data from '@lib/lab/replay.json';
import { todayMarket } from '@lib/lab/closes';
import { standings, type Standing } from '@lib/lab/contest';
import type { FactorSeries } from '@lib/lab/factors';
import type { Market } from '@lib/lab/portfolio';
import type { ReplayData } from '@lib/lab/replay';
import { BENCHMARK_ID } from '@lib/lab/replay';
import {
  challengeFor,
  monthKey,
  REPLAY_MIN_MONTHS,
  REPLAY_PERIODS_PER_YEAR,
  type Challenge,
} from '@lib/lab/replay-contest';
import { BENCHMARK_SYMBOL } from '@lib/lab/universe';
import { loadLabTable, type ContestRow, type EntryRow } from '@lib/lab/lab-db';

const REPLAY = data as ReplayData;

export function challengeOf(contest: ContestRow): Challenge | null {
  return contest.kind === 'replay' &&
    contest.replayStart &&
    contest.replayMonths
    ? challengeFor(REPLAY, contest.replayStart, contest.replayMonths)
    : null;
}

export interface ContestResults {
  rows: Standing[];
  /** History replay: entries still playing, with months reached. */
  playing: { userId: string; nickname: string; progress: number }[];
  market: Market;
  factors: FactorSeries | null;
  /** The contest as the engine sees it (masked months for a replay). */
  window: { startsOn: string; endsOn: string };
  benchmark: string;
  periodsPerYear: number;
  minPeriods: number;
}

export async function contestResults(
  contest: ContestRow,
  entries: EntryRow[],
): Promise<ContestResults> {
  if (contest.kind === 'replay') {
    const challenge = challengeOf(contest);
    if (!challenge) throw new Error('replay_contest_without_period');
    const months = contest.replayMonths!;
    const window = { startsOn: monthKey(0), endsOn: monthKey(months) };
    const finished = entries.filter((e) => e.progress >= months);
    return {
      rows: standings(
        { ...contest, ...window },
        challenge.market,
        challenge.factors,
        BENCHMARK_ID,
        finished,
        {
          periodsPerYear: REPLAY_PERIODS_PER_YEAR,
          minPeriods: REPLAY_MIN_MONTHS,
        },
      ),
      playing: entries
        .filter((e) => e.progress < months)
        .map((e) => ({
          userId: e.userId,
          nickname: e.nickname,
          progress: e.progress,
        }))
        .sort((a, b) => b.progress - a.progress),
      market: challenge.market,
      factors: challenge.factors,
      window,
      benchmark: BENCHMARK_ID,
      periodsPerYear: REPLAY_PERIODS_PER_YEAR,
      minPeriods: REPLAY_MIN_MONTHS,
    };
  }
  const table = await loadLabTable();
  const market = todayMarket(table);
  return {
    rows: standings(contest, market, table.factors, BENCHMARK_SYMBOL, entries),
    playing: [],
    market,
    factors: table.factors,
    window: { startsOn: contest.startsOn, endsOn: contest.endsOn },
    benchmark: BENCHMARK_SYMBOL,
    periodsPerYear: 252,
    minPeriods: 10,
  };
}
