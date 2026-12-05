import { useEffect, useMemo, useState } from 'react';
import raw from '@lib/lab/replay.json';
import {
  BENCHMARK_ID,
  monthLabel,
  replayFactors,
  replayMarket,
  type ReplayData,
} from '@lib/lab/replay';
import { parseSave, STARTING_CASH, type Save } from '@lib/lab/storage';
import type { Order } from '@lib/lab/portfolio';
import TradingDesk from './TradingDesk';

// "Trade through history": start at a past month with pretend cash, trade
// the market, industries and size/value portfolios, and step forward a month
// or a year at a time. Later months stay hidden until the student gets
// there. The portfolio is saved in this browser only.

const DATA: ReplayData = raw;
const MARKET = replayMarket(DATA);
const FACTORS = replayFactors(DATA);
const FACTOR_NOTE =
  'Monthly factors from the Ken French Data Library; the 5-factor model starts in July 1963, so months before that are left out of it.';
const PERIODS = MARKET.periods;
const INDEX = new Map(PERIODS.map((p, i) => [p, i]));
const LAST = PERIODS.length - 1;
const STORAGE_KEY = 'edu_web:lab_replay';
const isMonth = (k: string) => INDEX.has(k);
const BENCHMARK = { id: BENCHMARK_ID, name: 'US stock market' };

// Starts must leave at least a year to play.
const FIRST_YEAR = Number(PERIODS[0].slice(0, 4)) + 1;
const LAST_YEAR = Number(PERIODS[LAST - 12].slice(0, 4));
const PRESETS = [
  { key: '1929-01', name: '1929: before the crash' },
  { key: '1973-01', name: '1973: oil shock' },
  { key: '2000-01', name: '2000: dot-com peak' },
  { key: '2007-01', name: '2007: before the crisis' },
];
const MONTH_NAMES = Array.from({ length: 12 }, (_, i) =>
  monthLabel(`2000-${String(i + 1).padStart(2, '0')}`).slice(0, 3),
);

export default function ReplayTrader() {
  const [save, setSave] = useState<Save | null>(null);
  const [year, setYear] = useState(2000);
  const [month, setMonth] = useState(1);
  const [storageOk, setStorageOk] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    try {
      const text = window.localStorage.getItem(STORAGE_KEY);
      const saved = text ? parseSave(JSON.parse(text), isMonth) : null;
      if (saved?.current) setSave(saved);
    } catch {
      setStorageOk(false);
    }
  }, []);

  function persist(next: Save | null) {
    setSave(next);
    try {
      if (next) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(STORAGE_KEY);
      setStorageOk(true);
    } catch {
      setStorageOk(false);
    }
  }

  const startKey = `${year}-${String(month).padStart(2, '0')}`;
  const assets = useMemo(
    () => DATA.assets.map(({ id, name }) => ({ id, name })),
    [],
  );

  const storageNote = !storageOk && (
    <p className="max-w-measure rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      This browser is not saving your portfolio (storage is blocked or full). It
      will reset when you leave the page.
    </p>
  );

  if (!save) {
    return (
      <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-5">
        <h2 className="text-xl font-semibold">Pick a start month</h2>
        <p className="max-w-measure text-sm text-ink-muted">
          You get{' '}
          {STARTING_CASH.toLocaleString('en-US', {
            style: 'currency',
            currency: 'USD',
            maximumFractionDigits: 0,
          })}{' '}
          in cash at the end of that month. Data run from{' '}
          {monthLabel(PERIODS[0])} to {monthLabel(PERIODS[LAST])}.
        </p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={p.key === startKey}
              onClick={() => {
                setYear(Number(p.key.slice(0, 4)));
                setMonth(Number(p.key.slice(5)));
              }}
              className="rounded-full border border-slate-300 bg-white px-3 py-1 text-sm text-ink-muted hover:bg-slate-50 aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:font-medium aria-pressed:text-accent"
            >
              {p.name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-col text-sm">
            <span className="font-medium">Month</span>
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="mt-1 rounded border border-slate-300 bg-white px-3 py-2"
            >
              {MONTH_NAMES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-sm">
            <span className="font-medium">Year</span>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="mt-1 rounded border border-slate-300 bg-white px-3 py-2"
            >
              {Array.from(
                { length: LAST_YEAR - FIRST_YEAR + 1 },
                (_, i) => FIRST_YEAR + i,
              ).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!INDEX.has(startKey) || INDEX.get(startKey)! > LAST - 12}
            onClick={() =>
              persist({
                v: 1,
                start: startKey,
                current: startKey,
                cash: STARTING_CASH,
                orders: [],
              })
            }
            className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-50"
          >
            Start in {monthLabel(startKey)}
          </button>
        </div>
        {storageNote}
      </div>
    );
  }

  const start = INDEX.get(save.start)!;
  const end = INDEX.get(save.current!)!;
  const advance = (months: number) =>
    persist({ ...save, current: PERIODS[Math.min(end + months, LAST)] });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <p className="mr-auto text-sm">
          It is the end of{' '}
          <strong className="text-heading">{monthLabel(save.current!)}</strong>.
          You started in {monthLabel(save.start)}.
        </p>
        <button
          type="button"
          disabled={end >= LAST}
          onClick={() => advance(1)}
          className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-50"
        >
          Next month
        </button>
        <button
          type="button"
          disabled={end >= LAST}
          onClick={() => advance(12)}
          className="rounded border border-accent bg-white px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/5 disabled:opacity-50"
        >
          Next year
        </button>
        {confirmReset ? (
          <span className="flex items-center gap-2 text-sm">
            Erase this portfolio?
            <button
              type="button"
              onClick={() => {
                setConfirmReset(false);
                persist(null);
              }}
              className="rounded border border-red-300 bg-white px-2 py-1 text-red-700 hover:bg-red-50"
            >
              Yes, start over
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-ink hover:border-accent"
            >
              Keep it
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-ink hover:border-accent"
          >
            Start over
          </button>
        )}
      </div>
      {end >= LAST && (
        <p className="max-w-measure text-sm text-ink-muted">
          You have reached the latest month in the data. Start over to try
          another period.
        </p>
      )}
      {storageNote}
      <TradingDesk
        assets={assets}
        market={MARKET}
        benchmark={BENCHMARK}
        start={start}
        end={end}
        startCash={save.cash}
        orders={save.orders}
        onOrder={(order: Order) =>
          persist({ ...save, orders: [...save.orders, order] })
        }
        periodsPerYear={12}
        minReturns={12}
        periodName="month"
        periodLabel={monthLabel}
        factors={FACTORS}
        factorNote={FACTOR_NOTE}
        shortsOn={save.shorts ?? false}
        onShortsChange={(on) => persist({ ...save, shorts: on })}
      />
    </div>
  );
}
