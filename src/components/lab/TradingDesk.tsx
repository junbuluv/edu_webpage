import { useMemo, useState, type FormEvent } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  exposure,
  MAX_EXPOSURE,
  orderError,
  simulate,
  type Market,
  type Order,
} from '@lib/lab/portfolio';
import { metrics, returnsOf } from '@lib/lab/metrics';
import {
  factorFits,
  holdingStats,
  riskFree,
  type FactorSeries,
} from '@lib/lab/factors';
import ChartFrame from '@components/viz/ChartFrame';
import { FactorTable, HoldingStatsTable } from './StatsTables';

// The part of a Lab page that does not depend on where prices come from: the
// order form, holdings, performance figures, factor statistics and the value
// chart. The page owns the clock (which period is "now") and saving.

export interface Asset {
  id: string;
  name: string;
}

interface Props {
  assets: Asset[];
  market: Market;
  benchmark: Asset;
  /** Indexes into market.periods: where the portfolio began, and now. */
  start: number;
  end: number;
  startCash: number;
  orders: Order[];
  /**
   * Called with a valid order. A contest answers asynchronously: an error
   * from the server, or the notice to show instead of the default one.
   */
  onOrder: (order: Order) => void | Promise<OrderResult>;
  periodsPerYear: number;
  /** Returns needed before volatility, Sharpe, beta and alpha show. */
  minReturns: number;
  /** "month" or "trading day", for the waiting note. */
  periodName: string;
  periodLabel: (key: string) => string;
  /** Fama-French factors on the market's periods; null when none. */
  factors: FactorSeries | null;
  /** Where the factors come from and which periods they cover. */
  factorNote: string;
  /** The advanced option: new short sales allowed. */
  shortsOn: boolean;
  onShortsChange: (on: boolean) => void;
  /** Replaces the "Orders fill at ..." sentence. */
  fillNote?: string;
  /** When set, no order form: this sentence explains why. */
  readOnly?: string | null;
  /** Hides the short-sale checkbox (a contest fixes the setting). */
  shortsLocked?: boolean;
}

export interface OrderResult {
  error?: string;
  notice?: string;
}

type Side = Order['side'];
const SIDES: { side: Side; label: string; advanced: boolean }[] = [
  { side: 'buy', label: 'Buy', advanced: false },
  { side: 'sell', label: 'Sell', advanced: false },
  { side: 'short', label: 'Sell short', advanced: true },
  { side: 'cover', label: 'Buy to cover', advanced: true },
];
const isDollars = (side: Side) => side === 'buy' || side === 'short';

const usd = (x: number, cents = false) =>
  x.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const fixed = (x: number | null, digits = 2) =>
  x === null ? '—' : x.toFixed(digits);
const pctOrDash = (x: number | null) => (x === null ? '—' : pct(x));

export default function TradingDesk({
  assets,
  market,
  benchmark,
  start,
  end,
  startCash,
  orders,
  onOrder,
  periodsPerYear,
  minReturns,
  periodName,
  periodLabel,
  factors,
  factorNote,
  shortsOn,
  onShortsChange,
  fillNote,
  readOnly = null,
  shortsLocked = false,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [assetId, setAssetId] = useState(assets[0].id);
  const [side, setSide] = useState<Side>('buy');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const now = market.periods[end];
  const run = useMemo(
    () => simulate(market, startCash, start, end, orders),
    [market, startCash, start, end, orders],
  );
  const bench = useMemo(
    () =>
      simulate(market, startCash, start, end, [
        {
          at: market.periods[start],
          asset: benchmark.id,
          side: 'buy',
          dollars: startCash,
        },
      ]),
    [market, startCash, start, end, benchmark.id],
  );
  const rf = useMemo(
    () => riskFree(factors, market.cashReturns),
    [factors, market.cashReturns],
  );
  // A closed account's statistics stop where its equity reached zero.
  const last = run.closedAt ?? run.values.length - 1;
  const values = run.values.slice(0, last + 1);
  const stats = metrics(
    values,
    bench.values.slice(0, last + 1),
    rf.slice(start, start + last + 1),
    periodsPerYear,
    minReturns,
  );
  const fits = useMemo(
    () =>
      factors
        ? factorFits(
            returnsOf(values),
            factors,
            start + 1,
            periodsPerYear,
            minReturns,
          )
        : null,
    // `values` is rebuilt every render from `run`, which is the real input.
    [run, factors, start, periodsPerYear, minReturns],
  );
  const value = run.values.at(-1)!;
  const gross = exposure(run.book, run.prices);
  const name = (id: string) => assets.find((a) => a.id === id)?.name ?? id;

  const holdings = Object.entries(run.book.positions).map(([id, p]) => {
    const v = p.units * (run.prices[id] ?? 0);
    return {
      id,
      name: name(id),
      short: p.units < 0,
      value: v,
      weight: v / value,
      gain: v - p.cost,
      since: periodLabel(market.periods[p.opened]),
      stats: holdingStats(
        market.prices[id],
        p.opened,
        end,
        rf,
        factors,
        periodsPerYear,
        minReturns,
      ),
    };
  });

  const chart = run.values.map((v, i) => ({
    period: periodLabel(market.periods[start + i]),
    portfolio: Math.round(v),
    benchmark: Math.round(bench.values[i]),
  }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const n = Number(amount);
    const order: Order =
      side === 'buy' || side === 'short'
        ? { at: now, asset: assetId, side, dollars: Math.round(n * 100) / 100 }
        : { at: now, asset: assetId, side, fraction: n / 100 };
    const problem =
      run.closedAt !== null
        ? 'This account is closed. Start over to trade again.'
        : amount.trim() === '' || !Number.isFinite(n)
          ? 'Enter a number.'
          : orderError(run.book, order, run.prices, shortsOn);
    setError(problem);
    if (problem) return;
    setBusy(true);
    const result = await onOrder(order);
    setBusy(false);
    if (result?.error) {
      setError(result.error);
      return;
    }
    setAmount('');
    const what = name(assetId);
    if (result?.notice) {
      setNotice(result.notice);
      return;
    }
    setNotice(
      {
        buy: `Bought ${usd(n, true)} of ${what}`,
        sell: `Sold ${n}% of your ${what} holding`,
        short: `Sold ${usd(n, true)} of ${what} short`,
        cover: `Bought back ${n}% of your ${what} short position`,
      }[side] + ` at the ${periodLabel(now)} price.`,
    );
  }

  // The most the student could put in: cash for a buy, the margin room for a
  // short sale, everything for a sale or cover.
  function fillMax() {
    const room = Math.max(0, MAX_EXPOSURE * value - gross);
    const max =
      side === 'buy'
        ? Math.min(run.book.cash, room)
        : side === 'short'
          ? room
          : 100;
    setAmount(
      isDollars(side) ? (Math.floor(max * 100) / 100).toFixed(2) : '100',
    );
  }

  const waiting = `Shown after ${minReturns} ${periodName}s.`;
  const figures: [string, string, string?][] = [
    ['Portfolio value', usd(value), `Started with ${usd(startCash)}`],
    ['Cash', usd(run.book.cash)],
    ['Your return', pct(stats.totalReturn)],
    [`${benchmark.name}, same cash`, pct(stats.benchmarkReturn)],
    ['Return per year', pctOrDash(stats.annualReturn)],
    [
      'Volatility per year',
      stats.volatility === null
        ? '—'
        : `${(stats.volatility * 100).toFixed(1)}%`,
    ],
    ['Sharpe ratio', fixed(stats.sharpe)],
    ['Beta against the benchmark', fixed(stats.beta)],
    ['Alpha against the benchmark, per year', pctOrDash(stats.alpha)],
    ['Largest fall from a peak', `${(stats.maxDrawdown * 100).toFixed(1)}%`],
  ];
  if (shortsOn || holdings.some((h) => h.short)) {
    figures.splice(2, 0, [
      'Long plus short positions',
      `${((gross / Math.max(value, 1e-9)) * 100).toFixed(0)}% of equity`,
      `Limit ${MAX_EXPOSURE * 100}%`,
    ]);
  }

  return (
    <div className="space-y-8">
      <section aria-labelledby="desk-figures">
        <h2 id="desk-figures" className="text-xl font-semibold">
          Your portfolio at {periodLabel(now)}
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {figures.map(([label, v, note]) => (
            <div
              key={label}
              className="rounded-lg border border-slate-200 bg-white p-3"
            >
              <dt className="text-xs font-medium text-ink-muted">{label}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{v}</dd>
              {note && <dd className="text-xs text-ink-muted">{note}</dd>}
            </div>
          ))}
        </dl>
        {stats.volatility === null && (
          <p className="mt-2 max-w-measure text-sm text-ink-muted">
            Volatility, Sharpe ratio, beta and alpha need some history:{' '}
            {waiting}
          </p>
        )}
        {run.events.length > 0 && (
          <ul className="mt-3 max-w-measure space-y-1 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {run.events.map((e, i) => (
              <li key={i}>
                {e.kind === 'margin_call'
                  ? `Margin call at ${periodLabel(e.at)}: your equity fell below 25% of your positions, so all of them (${e.assets.map(name).join(', ')}) were closed at that ${periodName}'s prices.`
                  : `Account closed at ${periodLabel(e.at)}: your equity reached zero. Start over to trade again.`}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="desk-order"
        className="rounded-lg border border-slate-200 bg-slate-50 p-5"
      >
        <h2 id="desk-order" className="text-xl font-semibold">
          Place an order
        </h2>
        {readOnly ? (
          <p className="mt-1 max-w-measure text-sm text-ink-muted">
            {readOnly}
          </p>
        ) : (
          <>
            <p className="mt-1 max-w-measure text-sm text-ink-muted">
              {fillNote ?? `Orders fill at the ${periodLabel(now)} price.`} Buy
              with a dollar amount; sell a share of what you hold.
            </p>
            {!shortsLocked && (
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={shortsOn}
                  onChange={(e) => {
                    onShortsChange(e.target.checked);
                    if (!e.target.checked && side === 'short') setSide('buy');
                  }}
                  className="h-4 w-4 accent-accent"
                />
                <span className="font-medium">
                  Allow short sales (advanced)
                </span>
              </label>
            )}
            {shortsOn && (
              <p className="mt-1 max-w-measure text-sm text-ink-muted">
                Selling short borrows an asset and sells it: the proceeds go to
                your cash, and you gain if the price falls. Long plus short
                positions can be at most twice your equity. If your equity falls
                below 25% of your positions, a margin call closes all of them.
              </p>
            )}
            <form
              onSubmit={submit}
              className="mt-4 flex flex-wrap items-end gap-4"
            >
              <label className="flex flex-col text-sm">
                <span className="font-medium">Asset</span>
                <select
                  value={assetId}
                  onChange={(e) => setAssetId(e.target.value)}
                  className="mt-1 max-w-[22rem] rounded border border-slate-300 bg-white px-3 py-2"
                >
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {run.book.positions[a.id]
                        ? run.book.positions[a.id].units < 0
                          ? ' (short)'
                          : ' (held)'
                        : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col text-sm">
                <span className="font-medium">Order</span>
                <select
                  value={side}
                  onChange={(e) => {
                    setSide(e.target.value as Side);
                    setAmount('');
                    setError(null);
                  }}
                  className="mt-1 rounded border border-slate-300 bg-white px-3 py-2"
                >
                  {SIDES.filter(
                    (o) =>
                      !o.advanced ||
                      (o.side === 'short'
                        ? shortsOn
                        : shortsOn || holdings.some((h) => h.short)),
                  ).map((o) => (
                    <option key={o.side} value={o.side}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col text-sm">
                <span className="font-medium">
                  {isDollars(side)
                    ? 'Amount in dollars'
                    : 'Share of position, %'}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={isDollars(side) ? 0.01 : 1}
                  max={isDollars(side) ? undefined : 100}
                  step={isDollars(side) ? 0.01 : 1}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="mt-1 w-40 rounded border border-slate-300 bg-white px-3 py-2 tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={fillMax}
                className="rounded border border-slate-300 bg-white px-2 py-2 text-sm text-ink hover:border-accent"
              >
                {isDollars(side) ? 'Most allowed' : 'All of it'}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-50"
              >
                {busy ? 'Placing…' : 'Place order'}
              </button>
            </form>
            <div aria-live="polite" className="mt-3 text-sm">
              {error && <p className="font-medium text-red-700">{error}</p>}
              {notice && <p className="text-emerald-800">{notice}</p>}
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="desk-holdings">
        <h2 id="desk-holdings" className="text-xl font-semibold">
          Holdings
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50 text-left">
                <th scope="col" className="px-3 py-2 font-semibold">
                  Asset
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Position
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Value
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Weight
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Gain or loss
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {holdings.map((h) => (
                <tr key={h.id} className="border-b border-slate-200">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {name(h.id)}
                  </th>
                  <td className="px-3 py-2">{h.short ? 'Short' : 'Long'}</td>
                  <td className="px-3 py-2 text-right">{usd(h.value)}</td>
                  <td className="px-3 py-2 text-right">
                    {(h.weight * 100).toFixed(1)}%
                  </td>
                  <td className="px-3 py-2 text-right">{usd(h.gain)}</td>
                </tr>
              ))}
              <tr className="border-b border-slate-200">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  Cash
                </th>
                <td className="px-3 py-2">—</td>
                <td className="px-3 py-2 text-right">{usd(run.book.cash)}</td>
                <td className="px-3 py-2 text-right">
                  {((run.book.cash / value) * 100).toFixed(1)}%
                </td>
                <td className="px-3 py-2 text-right">—</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {holdings.length > 0 && (
        <section aria-labelledby="desk-holding-stats">
          <h2 id="desk-holding-stats" className="text-xl font-semibold">
            Holding statistics
          </h2>
          <p className="mt-1 max-w-measure text-sm text-ink-muted">
            Each holding's own figures since you opened the position. Alpha is
            the average return per year that the model's factors do not explain;
            a t-statistic beyond about 2 either way means it is unlikely to be
            luck. For a short position the figures are the asset's: you gain
            when its return and alpha are negative.
          </p>
          <HoldingStatsTable rows={holdings} periodName={periodName} />
        </section>
      )}

      <section aria-labelledby="desk-factors">
        <h2 id="desk-factors" className="text-xl font-semibold">
          Factor models for your portfolio
        </h2>
        <p className="mt-1 max-w-measure text-sm text-ink-muted">
          Your portfolio's {periodName === 'month' ? 'monthly' : 'daily'} return
          above the T-bill rate, regressed on the market (1-factor, CAPM), on
          market, size and value (Fama-French 3-factor), and on those plus
          profitability and investment (5-factor). {factorNote}
        </p>
        {fits ? (
          <FactorTable fits={fits} />
        ) : (
          <p className="mt-2 max-w-measure text-sm text-ink-muted">
            No factor data covers your holding period yet.
          </p>
        )}
      </section>

      <section aria-labelledby="desk-chart">
        <h2 id="desk-chart" className="text-xl font-semibold">
          Value over time
        </h2>
        <ChartFrame
          description={`Line chart: the value of your portfolio and of the same ${usd(startCash)} put entirely in ${benchmark.name}, at the end of each ${periodName} from ${periodLabel(market.periods[start])} to ${periodLabel(now)}.`}
          summary={`At ${periodLabel(now)}: your portfolio ${usd(value)} (${pct(stats.totalReturn)}); ${benchmark.name} ${usd(bench.values.at(-1)!)} (${pct(stats.benchmarkReturn)}).`}
        >
          <div className="mt-3 h-72">
            <ResponsiveContainer>
              <LineChart
                data={chart}
                margin={{ top: 8, right: 16, bottom: 8, left: 16 }}
              >
                <CartesianGrid
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 3"
                />
                <XAxis dataKey="period" minTickGap={24} fontSize={12} />
                <YAxis
                  width={72}
                  fontSize={12}
                  domain={['auto', 'auto']}
                  tickFormatter={(v: number) => usd(v)}
                />
                <Tooltip formatter={(v: number) => usd(v)} />
                <Legend verticalAlign="top" height={28} />
                <Line
                  type="linear"
                  dataKey="portfolio"
                  name="Your portfolio"
                  stroke="var(--chart-1)"
                  strokeWidth={2}
                  dot={chart.length < 30}
                  isAnimationActive={false}
                />
                <Line
                  type="linear"
                  dataKey="benchmark"
                  name={benchmark.name}
                  stroke="var(--chart-2)"
                  strokeWidth={2}
                  strokeDasharray="5 3"
                  dot={chart.length < 30}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
      </section>
    </div>
  );
}
