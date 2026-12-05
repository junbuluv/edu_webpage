import { useEffect, useMemo, useState } from 'react';
import { dayLabel, todayMarket, type PriceTable } from '@lib/lab/closes';
import type { FactorSeries } from '@lib/lab/factors';
import { parseSave, STARTING_CASH, type Save } from '@lib/lab/storage';
import { BENCHMARK_SYMBOL, UNIVERSE } from '@lib/lab/universe';
import type { Order } from '@lib/lab/portfolio';
import TradingDesk from './TradingDesk';

// "Trade today's market": real US stocks and funds at their latest
// end-of-day close (from /api/lab/closes, refreshed each weekday night). The
// clock is the calendar: come back on later days to see the portfolio move.
// The portfolio is saved in this browser only.

const STORAGE_KEY = 'edu_web:lab_today';
const isDay = (k: string) => /^\d{4}-\d{2}-\d{2}$/.test(k);
const BENCHMARK = { id: BENCHMARK_SYMBOL, name: 'S&P 500 (SPY)' };

type Table = PriceTable & {
  factors: FactorSeries | null;
  factorsThrough: string | null;
};
type Load =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; table: Table };

export default function TodayTrader() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [save, setSave] = useState<Save | null>(null);
  const [storageOk, setStorageOk] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    try {
      const text = window.localStorage.getItem(STORAGE_KEY);
      if (text) setSave(parseSave(JSON.parse(text), isDay));
    } catch {
      setStorageOk(false);
    }
    fetch('/api/lab/closes')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))
      .then((table: Table) => setLoad({ state: 'ready', table }))
      .catch(() => setLoad({ state: 'failed' }));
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

  const market = useMemo(
    () => (load.state === 'ready' ? todayMarket(load.table) : null),
    [load],
  );
  const assets = useMemo(
    () =>
      market
        ? UNIVERSE.filter((l) =>
            market.prices[l.symbol]?.some((p) => p !== null),
          ).map((l) => ({ id: l.symbol, name: `${l.symbol} · ${l.name}` }))
        : [],
    [market],
  );

  if (load.state === 'loading') {
    return <p className="text-sm text-ink-muted">Loading prices…</p>;
  }
  if (
    load.state === 'failed' ||
    !market ||
    market.periods.length === 0 ||
    !assets.some((a) => a.id === BENCHMARK_SYMBOL)
  ) {
    return (
      <p className="max-w-measure rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        Prices for today's market are not available right now. Try again later,
        or{' '}
        <a href="/lab/replay" className="font-medium underline">
          trade through history
        </a>{' '}
        instead.
      </p>
    );
  }

  const end = market.periods.length - 1;
  const latest = market.periods[end];
  const start = save ? market.periods.indexOf(save.start) : -1;

  const storageNote = !storageOk && (
    <p className="max-w-measure rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      This browser is not saving your portfolio (storage is blocked or full). It
      will reset when you leave the page.
    </p>
  );
  const startButton = (
    <button
      type="button"
      onClick={() =>
        persist({ v: 1, start: latest, cash: STARTING_CASH, orders: [] })
      }
      className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong"
    >
      Start with $100,000 at the {dayLabel(latest)} close
    </button>
  );

  if (!save || start < 0) {
    return (
      <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-5">
        <h2 className="text-xl font-semibold">Open a pretend account</h2>
        <p className="max-w-measure text-sm text-ink-muted">
          {save
            ? 'Your saved portfolio began before the oldest stored prices, so it cannot be valued. Start a new one.'
            : `Prices are closes through ${dayLabel(latest)}. Come back on later days to see how your choices do.`}
        </p>
        {startButton}
        {storageNote}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <p className="mr-auto text-sm">
          Latest close:{' '}
          <strong className="text-heading">{dayLabel(latest)}</strong>. You
          started on {dayLabel(save.start)}.
        </p>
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
      {storageNote}
      <TradingDesk
        assets={assets}
        market={market}
        benchmark={BENCHMARK}
        start={start}
        end={end}
        startCash={save.cash}
        orders={save.orders}
        onOrder={(order: Order) =>
          persist({ ...save, orders: [...save.orders, order] })
        }
        periodsPerYear={252}
        minReturns={20}
        periodName="trading day"
        periodLabel={dayLabel}
        factors={load.table.factors}
        factorNote={
          load.table.factorsThrough
            ? `Daily factors from the Ken French Data Library, published through ${dayLabel(load.table.factorsThrough)}, about two months behind; later days are left out.`
            : 'The daily factors from the Ken French Data Library have not been loaded yet.'
        }
        shortsOn={save.shorts ?? false}
        onShortsChange={(on) => persist({ ...save, shorts: on })}
      />
    </div>
  );
}
