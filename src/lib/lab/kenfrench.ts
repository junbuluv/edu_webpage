// Daily Fama-French factors for the Lab's today's-market page, from the Ken
// French Data Library's two daily files (3-factor and 5-factor). Parsing,
// merging and lining up with the price table's days. Pure and alias-free so
// `node --test` can run it. Values are stored as the library gives them,
// percent per day, and turned into decimals only when lined up.
import type { FactorSeries } from './factors.ts';

export const KEN_FRENCH_FTP =
  'https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/';
export const DAILY_FILES = {
  three: 'F-F_Research_Data_Factors_daily_CSV.zip',
  five: 'F-F_Research_Data_5_Factors_2x3_daily_CSV.zip',
};

/** One day's factors, percent. 5-factor keys are absent until published. */
export type DailyFactors = Partial<Record<keyof FactorSeries, number>>;
export interface FactorRow {
  day: string;
  factors: DailyFactors;
}

/**
 * The rows of a daily file from `from` on: after the header line
 * (",Mkt-RF,SMB,..."), lines "YYYYMMDD, v, v, ..." until the first line
 * that is not one. Throws when the header is not `header`, so a changed
 * file stops the job instead of storing wrong columns.
 */
export function parseDaily(
  csv: string,
  header: string[],
  from: string,
): { day: string; values: number[] }[] {
  const lines = csv.split(/\r?\n/);
  const h = lines.findIndex((l) => l.startsWith(','));
  const found = (lines[h] ?? '')
    .split(',')
    .slice(1)
    .map((s) => s.trim());
  if (found.join(',') !== header.join(',')) {
    throw new Error(`unexpected header: ${found.join(',')}`);
  }
  const out: { day: string; values: number[] }[] = [];
  for (const line of lines.slice(h + 1)) {
    const m = line.match(/^\s*(\d{4})(\d{2})(\d{2}),(.+)$/);
    if (!m) break;
    const day = `${m[1]}-${m[2]}-${m[3]}`;
    if (day < from) continue;
    const values = m[4].split(',').map((x) => Number(x.trim()));
    if (values.length !== header.length || values.some((v) => !(v > -99))) {
      throw new Error(`bad row: ${line}`);
    }
    out.push({ day, values });
  }
  return out;
}

export const THREE_HEADER = ['Mkt-RF', 'SMB', 'HML', 'RF'];
export const FIVE_HEADER = ['Mkt-RF', 'SMB', 'HML', 'RMW', 'CMA', 'RF'];

/** Both files' rows from `from` on, one row per day, oldest first. */
export function mergeDaily(
  threeCsv: string,
  fiveCsv: string,
  from: string,
): FactorRow[] {
  const byDay = new Map<string, DailyFactors>();
  for (const {
    day,
    values: [m, s, h, rf],
  } of parseDaily(threeCsv, THREE_HEADER, from)) {
    byDay.set(day, { mktRf3: m, smb3: s, hml3: h, rf });
  }
  for (const {
    day,
    values: [m, s, h, r, c, rf],
  } of parseDaily(fiveCsv, FIVE_HEADER, from)) {
    byDay.set(day, {
      rf,
      ...byDay.get(day),
      mktRf5: m,
      smb5: s,
      hml5: h,
      rmw: r,
      cma: c,
    });
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, factors]) => ({ day, factors }));
}

const KEYS: (keyof FactorSeries)[] = [
  'mktRf3',
  'smb3',
  'hml3',
  'mktRf5',
  'smb5',
  'hml5',
  'rmw',
  'cma',
  'rf',
];

/** Stored rows as decimal series on the price table's days (null if none). */
export function alignFactors(rows: FactorRow[], days: string[]): FactorSeries {
  const byDay = new Map(rows.map((r) => [r.day, r.factors]));
  return Object.fromEntries(
    KEYS.map((k) => [
      k,
      days.map((d) => {
        const v = byDay.get(d)?.[k];
        return typeof v === 'number' ? v / 100 : null;
      }),
    ]),
  ) as FactorSeries;
}
