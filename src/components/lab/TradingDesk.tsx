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
  orderError,
  simulate,
  type Market,
  type Order,
} from '@lib/lab/portfolio';
import { metrics } from '@lib/lab/metrics';
import ChartFrame from '@components/viz/ChartFrame';

// The part of a Lab page that does not depend on where prices come from: the
// order form, holdings, performance figures and the value chart. The page
// owns the clock (which period is "now") and saving.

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
  onOrder: (order: Order) => void;
  periodsPerYear: number;
  /** Returns needed before volatility, Sharpe, beta and alpha show. */
  minReturns: number;
  /** "month" or "trading day", for the waiting note. */
  periodName: string;
  periodLabel: (key: string) => string;
}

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
}: Props) {
  const [assetId, setAssetId] = useState(assets[0].id);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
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
  const stats = metrics(
    run.values,
    bench.values,
    market.cashReturns.slice(start, end + 1),
    periodsPerYear,
    minReturns,
  );
  const value = run.values.at(-1)!;
  const name = (id: string) => assets.find((a) => a.id === id)?.name ?? id;

  const holdings = Object.entries(run.book.positions).map(([id, p]) => {
    const v = p.units * (run.prices[id] ?? 0);
    return { id, value: v, weight: v / value, gain: v - p.cost };
  });

  const chart = run.values.map((v, i) => ({
    period: periodLabel(market.periods[start + i]),
    portfolio: Math.round(v),
    benchmark: Math.round(bench.values[i]),
  }));

  function submit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const n = Number(amount);
    const order: Order =
      side === 'buy'
        ? { at: now, asset: assetId, side, dollars: Math.round(n * 100) / 100 }
        : { at: now, asset: assetId, side, fraction: n / 100 };
    const problem =
      amount.trim() === '' || !Number.isFinite(n)
        ? 'Enter a number.'
        : orderError(run.book, order, run.prices[assetId]);
    setError(problem);
    if (problem) return;
    onOrder(order);
    setAmount('');
    const when = `at the ${periodLabel(now)} price`;
    setNotice(
      side === 'buy'
        ? `Bought ${usd(n, true)} of ${name(assetId)} ${when}.`
        : `Sold ${n}% of your ${name(assetId)} holding ${when}.`,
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
    ['Alpha per year', pctOrDash(stats.alpha)],
    ['Largest fall from a peak', `${(stats.maxDrawdown * 100).toFixed(1)}%`],
  ];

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
      </section>

      <section
        aria-labelledby="desk-order"
        className="rounded-lg border border-slate-200 bg-slate-50 p-5"
      >
        <h2 id="desk-order" className="text-xl font-semibold">
          Place an order
        </h2>
        <p className="mt-1 max-w-measure text-sm text-ink-muted">
          Orders fill at the {periodLabel(now)} price. Buy with a dollar amount;
          sell a share of what you hold.
        </p>
        <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-4">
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
                  {run.book.positions[a.id] ? ' (held)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-sm">
            <span className="font-medium">Buy or sell</span>
            <select
              value={side}
              onChange={(e) => {
                setSide(e.target.value as 'buy' | 'sell');
                setAmount('');
                setError(null);
              }}
              className="mt-1 rounded border border-slate-300 bg-white px-3 py-2"
            >
              <option value="buy">Buy</option>
              <option value="sell">Sell</option>
            </select>
          </label>
          <label className="flex flex-col text-sm">
            <span className="font-medium">
              {side === 'buy' ? 'Amount in dollars' : 'Share of holding, %'}
            </span>
            <input
              type="number"
              inputMode="decimal"
              min={side === 'buy' ? 0.01 : 1}
              max={side === 'buy' ? undefined : 100}
              step={side === 'buy' ? 0.01 : 1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1 w-40 rounded border border-slate-300 bg-white px-3 py-2 tabular-nums"
            />
          </label>
          <button
            type="button"
            onClick={() =>
              setAmount(
                side === 'buy'
                  ? (Math.floor(run.book.cash * 100) / 100).toFixed(2)
                  : '100',
              )
            }
            className="rounded border border-slate-300 bg-white px-2 py-2 text-sm text-ink hover:border-accent"
          >
            {side === 'buy' ? 'All cash' : 'All of it'}
          </button>
          <button
            type="submit"
            className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong"
          >
            Place order
          </button>
        </form>
        <div aria-live="polite" className="mt-3 text-sm">
          {error && <p className="font-medium text-red-700">{error}</p>}
          {notice && <p className="text-emerald-800">{notice}</p>}
        </div>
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
