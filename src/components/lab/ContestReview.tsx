import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import ChartFrame from '@components/viz/ChartFrame';

// The class review of a finished contest: where entries sit on risk and on
// beta, how many beat the benchmark, and how their Sharpe ratios compare with
// portfolios picked at random. Everything is computed on the server; this
// only draws it. Nicknames only.

interface Point {
  nickname: string;
  mine: boolean;
  rank: number | null;
  status: string;
  totalReturn: number;
  volatility: number | null;
  beta: number | null;
  sharpe: number | null;
  /** Share of random portfolios with a lower Sharpe ratio. */
  percentile: number | null;
}

interface Props {
  days: number;
  from: string;
  to: string;
  /** Growth of cash at the T-bill rate over the contest, as a decimal. */
  rfTotal: number;
  spy: {
    totalReturn: number;
    volatility: number | null;
    sharpe: number | null;
  };
  points: Point[];
  bins: { from: number; to: number; count: number }[];
  randomCount: number;
  randomSize: number;
  medianRandom: number | null;
  luckyBest: number | null;
  /** "S&P 500" for today's market, "US stock market" for a history replay. */
  benchmarkName: string;
  /** "trading day" or "month". */
  periodName: string;
}

// Round ticks (a step of 1, 2, 5, 10, 20 or 50 points) with room past the
// highest and lowest dots, so no dot sits on the chart's edge.
function returnAxis(values: number[]): {
  domain: [number, number];
  ticks: number[];
} {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const step = [1, 2, 5, 10, 20, 50].find((s) => (hi - lo) / s <= 5) ?? 100;
  const first = Math.floor(lo / step - 0.25) * step;
  const last = Math.ceil(hi / step + 0.25) * step;
  const ticks = Array.from(
    { length: Math.round((last - first) / step) + 1 },
    (_, i) => first + i * step,
  );
  return { domain: [first, last], ticks };
}

const pct = (x: number, digits = 1) =>
  `${x >= 0 ? '+' : ''}${(x * 100).toFixed(digits)}%`;
const share = (x: number) => `${Math.round(x * 100)}%`;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0
    ? null
    : s.length % 2
      ? s[(s.length - 1) / 2]
      : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export default function ContestReview({
  days,
  from,
  to,
  rfTotal,
  spy,
  points,
  bins,
  randomCount,
  randomSize,
  medianRandom,
  luckyBest,
  benchmarkName,
  periodName,
}: Props) {
  const me = points.find((p) => p.mine) ?? null;
  const beat = points.filter((p) => p.totalReturn > spy.totalReturn).length;
  const classMedian = median(
    points.flatMap((p) => (p.sharpe === null ? [] : [p.sharpe])),
  );

  const risk = (mine: boolean) =>
    points
      .filter((p) => p.mine === mine && p.volatility !== null)
      .map((p) => ({
        x: +(p.volatility! * 100).toFixed(2),
        y: +(p.totalReturn * 100).toFixed(2),
        name: p.nickname,
      }));
  const betas = (mine: boolean) =>
    points
      .filter((p) => p.mine === mine && p.beta !== null)
      .map((p) => ({
        x: +p.beta!.toFixed(2),
        y: +(p.totalReturn * 100).toFixed(2),
        name: p.nickname,
      }));
  const yAxis = returnAxis([
    ...points.map((p) => p.totalReturn * 100),
    spy.totalReturn * 100,
  ]);
  const spyPoint =
    spy.volatility === null
      ? []
      : [
          {
            x: +(spy.volatility * 100).toFixed(2),
            y: +(spy.totalReturn * 100).toFixed(2),
            name: benchmarkName,
          },
        ];
  // The security market line through cash (beta 0) and the benchmark (beta 1).
  const betaXs = points.flatMap((p) => (p.beta === null ? [] : [p.beta]));
  // Half-step ticks with a little room past the outermost dots.
  const lo = Math.floor(Math.min(-0.5, ...betaXs) * 2 - 0.5) / 2;
  const hi = Math.ceil(Math.max(1.5, ...betaXs) * 2 + 0.5) / 2;
  const betaTicks = Array.from(
    { length: Math.round((hi - lo) * 2) + 1 },
    (_, i) => lo + i / 2,
  );
  const sml = (b: number) => (rfTotal + b * (spy.totalReturn - rfTotal)) * 100;
  const histogramData = bins.map((b) => ({
    label: ((b.from + b.to) / 2).toFixed(1),
    count: b.count,
    mine:
      me?.sharpe != null && me.sharpe >= b.from && me.sharpe <= b.to + 1e-12,
  }));

  const tooltip = <Tooltip cursor={{ strokeDasharray: '3 3' }} />;

  return (
    <div className="space-y-10">
      <section aria-labelledby="review-summary">
        <h2 id="review-summary" className="text-xl font-semibold">
          The class in numbers
        </h2>
        <ul className="mt-3 max-w-measure list-disc space-y-1 pl-5 text-sm">
          <li>
            {beat} of {points.length}{' '}
            {points.length === 1 ? 'entry' : 'entries'} beat the {benchmarkName}
            , which returned {pct(spy.totalReturn)} from {from} to {to}.
          </li>
          {classMedian !== null && medianRandom !== null && (
            <li>
              The class's median Sharpe ratio was {classMedian.toFixed(2)}; a
              typical random portfolio of {randomSize} picks from the contest
              list had {medianRandom.toFixed(2)}.
            </li>
          )}
          {luckyBest !== null && (
            <li>
              If every entry had been a random portfolio, the best of{' '}
              {points.length} would usually have had a Sharpe ratio near{' '}
              {luckyBest.toFixed(2)}. A top rank above that is harder to put
              down to luck alone.
            </li>
          )}
          {me?.percentile != null && (
            <li>
              <strong>You:</strong> Sharpe ratio {me.sharpe!.toFixed(2)}, better
              than {share(me.percentile)} of the{' '}
              {randomCount.toLocaleString('en-US')} random portfolios.
            </li>
          )}
        </ul>
      </section>

      <section aria-labelledby="review-risk">
        <h2 id="review-risk" className="text-xl font-semibold">
          Risk against return
        </h2>
        <p className="mt-1 max-w-measure text-sm text-ink-muted">
          Volatility per year across, total return up. Higher and further left
          is better; the Sharpe ratio rewards both.
        </p>
        <ChartFrame
          description={`Scatter chart: each entry's volatility per year (across) against its total return over the contest (up), with the ${benchmarkName} as a separate marker${me ? ' and your entry highlighted' : ''}.`}
          summary={`${points.length} entries. ${benchmarkName}: return ${pct(spy.totalReturn)}${spy.volatility === null ? '' : `, volatility ${(spy.volatility * 100).toFixed(1)}%`}.${me && me.volatility !== null ? ` You: return ${pct(me.totalReturn)}, volatility ${(me.volatility * 100).toFixed(1)}%.` : ''}`}
        >
          <div className="mt-3 h-72">
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 8, right: 16, bottom: 24, left: 8 }}>
                <CartesianGrid
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 3"
                />
                <XAxis
                  type="number"
                  dataKey="x"
                  name="Volatility"
                  unit="%"
                  fontSize={12}
                  label={{
                    value: 'volatility per year, %',
                    position: 'insideBottom',
                    offset: -14,
                    fontSize: 12,
                  }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  name="Return"
                  unit="%"
                  width={56}
                  fontSize={12}
                  domain={yAxis.domain}
                  ticks={yAxis.ticks}
                />
                <ZAxis range={[60, 60]} />
                <ReferenceLine y={0} stroke="var(--chart-ref)" />
                {tooltip}
                <Legend verticalAlign="top" height={28} />
                <Scatter
                  name="Classmates"
                  data={risk(false)}
                  fill="var(--chart-1)"
                  fillOpacity={0.7}
                  isAnimationActive={false}
                />
                <Scatter
                  name={benchmarkName}
                  data={spyPoint}
                  fill="var(--chart-3)"
                  shape="diamond"
                  isAnimationActive={false}
                />
                {me && (
                  <Scatter
                    name="You"
                    data={risk(true)}
                    fill="var(--chart-2)"
                    shape="star"
                    isAnimationActive={false}
                  />
                )}
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
      </section>

      <section aria-labelledby="review-beta">
        <h2 id="review-beta" className="text-xl font-semibold">
          Beta against return
        </h2>
        <p className="mt-1 max-w-measure text-sm text-ink-muted">
          The line is the security market line for this contest: what the CAPM
          says a portfolio with that beta should have earned, given the{' '}
          {benchmarkName}'s return. Dots above it beat the CAPM (positive
          alpha); dots below fell short.
        </p>
        <ChartFrame
          description={`Scatter chart: each entry's beta against the ${benchmarkName} (across) and total return over the contest (up), with the security market line through cash at beta 0 and the ${benchmarkName} at beta 1.`}
          summary={`Security market line: ${pct(rfTotal)} at beta 0, ${pct(spy.totalReturn)} at beta 1.${me && me.beta !== null ? ` You: beta ${me.beta.toFixed(2)}, return ${pct(me.totalReturn)}, ${me.totalReturn * 100 >= sml(me.beta) ? 'above' : 'below'} the line.` : ''}`}
        >
          <div className="mt-3 h-72">
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 8, right: 16, bottom: 24, left: 8 }}>
                <CartesianGrid
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 3"
                />
                <XAxis
                  type="number"
                  dataKey="x"
                  name="Beta"
                  domain={[lo, hi]}
                  ticks={betaTicks}
                  fontSize={12}
                  tickFormatter={(v: number) => v.toFixed(1)}
                  label={{
                    value: `beta against the ${benchmarkName}`,
                    position: 'insideBottom',
                    offset: -14,
                    fontSize: 12,
                  }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  name="Return"
                  unit="%"
                  width={56}
                  fontSize={12}
                  domain={yAxis.domain}
                  ticks={yAxis.ticks}
                />
                <ZAxis range={[60, 60]} />
                <ReferenceLine
                  segment={[
                    { x: lo, y: sml(lo) },
                    { x: hi, y: sml(hi) },
                  ]}
                  stroke="var(--chart-ref)"
                  strokeDasharray="5 3"
                  ifOverflow="hidden"
                />
                {tooltip}
                <Legend verticalAlign="top" height={28} />
                <Scatter
                  name="Classmates"
                  data={betas(false)}
                  fill="var(--chart-1)"
                  fillOpacity={0.7}
                  isAnimationActive={false}
                />
                {me && (
                  <Scatter
                    name="You"
                    data={betas(true)}
                    fill="var(--chart-2)"
                    shape="star"
                    isAnimationActive={false}
                  />
                )}
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
      </section>

      <section aria-labelledby="review-luck">
        <h2 id="review-luck" className="text-xl font-semibold">
          Skill or luck?
        </h2>
        <p className="mt-1 max-w-measure text-sm text-ink-muted">
          {randomCount.toLocaleString('en-US')} portfolios, each {randomSize}{' '}
          picks from the contest list chosen at random, equal amounts bought at
          the start and held. The bars count how many reached each Sharpe ratio.
          Over {days} {periodName}s, chance alone spreads results this widely.
        </p>
        <ChartFrame
          description={`Histogram: how many of ${randomCount} random portfolios reached each range of Sharpe ratio${me ? ', with the bar holding your Sharpe ratio highlighted' : ''}.`}
          summary={`Random portfolios: median Sharpe ratio ${medianRandom?.toFixed(2) ?? 'not available'}.${me?.percentile != null ? ` Yours beat ${share(me.percentile)} of them.` : ''}`}
        >
          <div className="mt-3 h-64">
            <ResponsiveContainer>
              <BarChart
                data={histogramData}
                margin={{ top: 8, right: 16, bottom: 24, left: 8 }}
              >
                <CartesianGrid
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 3"
                />
                <XAxis
                  dataKey="label"
                  fontSize={12}
                  interval={3}
                  label={{
                    value: 'Sharpe ratio',
                    position: 'insideBottom',
                    offset: -14,
                    fontSize: 12,
                  }}
                />
                <YAxis width={40} fontSize={12} allowDecimals={false} />
                <Tooltip formatter={(v: number) => [v, 'portfolios']} />
                <Bar dataKey="count" isAnimationActive={false}>
                  {histogramData.map((b, i) => (
                    <Cell
                      key={i}
                      fill={b.mine ? 'var(--chart-2)' : 'var(--chart-1)'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
      </section>

      <section aria-labelledby="review-table">
        <h2 id="review-table" className="text-xl font-semibold">
          Each entry against chance
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50 text-left">
                <th scope="col" className="px-3 py-2 font-semibold">
                  Rank
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Nickname
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Return
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Sharpe ratio
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Beat this share of random portfolios
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {points.map((p) => (
                <tr
                  key={p.nickname}
                  className={
                    p.mine
                      ? 'border-b border-slate-200 bg-accent/5 font-medium'
                      : 'border-b border-slate-200'
                  }
                >
                  <td className="px-3 py-2">{p.rank ?? '—'}</td>
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {p.nickname}
                    {p.mine && (
                      <span className="ml-2 text-xs text-ink-muted">(you)</span>
                    )}
                  </th>
                  <td className="px-3 py-2 text-right">{pct(p.totalReturn)}</td>
                  <td className="px-3 py-2 text-right">
                    {p.sharpe === null ? '—' : p.sharpe.toFixed(2)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {p.percentile === null ? '—' : share(p.percentile)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
