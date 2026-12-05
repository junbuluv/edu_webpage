// One run of the daily price update for the Lab's "Trade today's market"
// page. The cron route supplies the price source and the database as plain
// functions, so this ordering logic is pure and alias-free and `node --test`
// runs it with fakes.
//
// Order matters: splits for the whole batch are fetched first, so a day is
// never stored without its split; a split is applied right after its own day
// is stored, so every earlier row (from this run or before) gets it once.
// Any failure stops the run; the next run starts after the last stored day.
import {
  addDays,
  applySplit,
  daysToFetch,
  pickCloses,
  pickSplits,
  type DayRow,
} from './closes.ts';

export interface UpdateDeps {
  /** Today's date in New York; the latest day fetched is the one before. */
  today: string;
  lastDay(): Promise<string | null>;
  fetchDay(day: string): Promise<unknown>;
  fetchSplits(from: string, to: string): Promise<unknown>;
  rowsBefore(day: string): Promise<DayRow[]>;
  saveRows(rows: DayRow[]): Promise<void>;
  deleteBefore(day: string): Promise<void>;
  /** Wait between calls to the price source (its free tier allows 5 a minute). */
  pause(): Promise<void>;
}

export interface UpdateResult {
  ok: boolean;
  stored: string[];
  /** Weekdays with no prices: market holidays. */
  empty: string[];
  splitsApplied: number;
  error?: string;
}

export const UPDATE_LIMITS = { backfill: 20, perRun: 8, keepDays: 400 };

export async function updatePrices(
  deps: UpdateDeps,
  symbols: Set<string>,
  limits = UPDATE_LIMITS,
): Promise<UpdateResult> {
  const result: UpdateResult = {
    ok: true,
    stored: [],
    empty: [],
    splitsApplied: 0,
  };
  try {
    const days = daysToFetch(
      await deps.lastDay(),
      deps.today,
      limits.backfill,
      limits.perRun,
    );
    if (days.length > 0) {
      const splits = pickSplits(
        await deps.fetchSplits(days[0], days[days.length - 1]),
        symbols,
      );
      if (!splits) throw new Error('unexpected_splits_answer');
      for (const day of days) {
        await deps.pause();
        const closes = pickCloses(await deps.fetchDay(day), symbols);
        if (!closes) throw new Error('unexpected_prices_answer');
        if (Object.keys(closes).length === 0) {
          result.empty.push(day);
          continue;
        }
        await deps.saveRows([{ day, closes }]);
        result.stored.push(day);
        for (const split of splits.filter((s) => s.day === day)) {
          const changed = applySplit(await deps.rowsBefore(day), split);
          if (changed.length > 0) await deps.saveRows(changed);
          result.splitsApplied += 1;
        }
      }
    }
    await deps.deleteBefore(addDays(deps.today, -limits.keepDays));
  } catch (error) {
    result.ok = false;
    result.error = error instanceof Error ? error.message : String(error);
  }
  return result;
}
