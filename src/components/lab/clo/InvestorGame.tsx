import { useMemo } from 'react';
import type { MouseEvent } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import ChartFrame from '@components/viz/ChartFrame';
import {
  CCC_LIMIT,
  EQUITY,
  INCENTIVE,
  LOT,
  POOL,
  POOL_LOTS,
} from '@lib/clo/deal';
import {
  INDUSTRIES,
  LONGEST,
  QUARTERS,
  RATINGS,
  type Rating,
} from '@lib/clo/economy';
import { universe } from '@lib/clo/loans';
import { readyMade, type ReadyMade } from '@lib/clo/managers';
import {
  INVESTOR_KEY,
  newSeed,
  parseInvestorSave,
  type InvestorSave,
} from '@lib/clo/save';
import {
  endOf,
  projectEquityReturn,
  runDeal,
  type DealResult,
  type DealRun,
  type EquityAction,
  type QuarterRecord,
} from '@lib/clo/simulate';
import { pluralize } from '@lib/text/plural';
import EquityDecisions, { decisionsText } from './EquityDecisions';
import { cutPercent, money, percent, returnText } from './format';
import QuarterReport from './QuarterReport';
import { useSavedGame } from './useSavedGame';
import {
  Figures,
  GameFrame,
  note,
  outline,
  primary,
  secondary,
  SettingUp,
  stageHeading,
  type HeadingRef,
} from './ui';

// "Play the equity investor": compare five ready-made CLOs, buy the equity
// of one at launch, hold it quarter by quarter (calling, refinancing or
// resetting the deal when the student decides to), then see how all five
// did in the same economy, and how the student's CLO would have done with
// no decisions. Only the seed, the pick, the quarter reached and the
// decisions are kept, in this browser; the deals are replayed from them.

/** One line color for each of the five CLOs, in the order of the cards. */
const SERIES = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-ink)',
];
/** Where a return stands among the five, by how many were higher. */
const PLACES = [
  'the highest',
  'the second highest',
  'the third highest',
  'the fourth highest',
  'the lowest',
];
/** The chart marks the end of each year, up to quarter `last`. */
const yearEnds = (last: number) =>
  Array.from({ length: Math.floor(last / 4) + 1 }, (_, i) => i * 4);

/** A ready-made CLO as its card shows it. */
interface Offer {
  deal: ReadyMade;
  /** The share of the starting pool's loans in each rating. */
  shares: [rating: Rating, share: number][];
  /** The average spread over SOFR that the starting pool pays. */
  spread: number;
  /** How many industries the starting pool lends to. */
  industries: number;
  /** The equity's return a year in the launch test's base case. */
  projected: number;
}

/** A CLO run to its end. */
interface Ended {
  quarters: QuarterRecord[];
  result: DealResult;
}

const freshGame = (): InvestorSave => ({
  v: 2,
  seed: newSeed(),
  pick: null,
  quarter: 0,
  actions: [],
});

/** A saved game at a quarter this page can show: a deal is held from 1. */
function settled(save: InvestorSave): InvestorSave {
  return save.pick !== null && save.quarter < 1
    ? { ...save, quarter: 1 }
    : save;
}

/** The five CLOs of a game, and the name of every company in it. */
function gameOf(seed: number) {
  const loans = new Map(universe(seed).map((loan) => [loan.id, loan]));
  const offers = readyMade(seed).map((deal): Offer => {
    const { loanIds, seniorFee, subFee } = deal.input;
    const pool = loanIds.flatMap((id) => loans.get(id) ?? []);
    const lots = Math.max(1, pool.length);
    return {
      deal,
      shares: RATINGS.map((rating) => [
        rating,
        pool.filter((loan) => loan.rating === rating).length / lots,
      ]),
      spread: pool.reduce((sum, loan) => sum + loan.spread, 0) / lots,
      industries: new Set(pool.map((loan) => loan.industry)).size,
      projected: projectEquityReturn(seed, loanIds, seniorFee, subFee),
    };
  });
  return { offers, nameOf: (id: string) => loans.get(id)?.name ?? id };
}

/** The pick's deal with the student's decisions, run to `quarter`. */
const heldRun = (save: InvestorSave, offers: Offer[], quarter: number) =>
  runDeal(
    {
      ...offers[save.pick ?? 0].deal.input,
      seed: save.seed,
      actions: save.actions,
    },
    quarter,
  );

/** All five deals run to the end with no decisions, in the one economy the seed draws. */
function runAll(seed: number, offers: Offer[]): Ended[] | null {
  const ended: Ended[] = [];
  for (const { deal } of offers) {
    const run = runDeal({ ...deal.input, seed }, QUARTERS);
    // A deal run to quarter 32 always has a result.
    if (!run.result) return null;
    ended.push({ quarters: run.quarters, result: run.result });
  }
  return ended;
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
/** All the cash one quarter paid to the equity: interest, then principal. */
const cashTo = (r: QuarterRecord) => r.payments.toEquity + r.principal.toEquity;
const defaultsIn = (r: QuarterRecord) =>
  r.events.filter((e) => e.kind === 'default');
/** A fee as the cards and the page write it. */
const feeText = (fee: number) => `${percent(fee, 2)} a year`;

function Choose({
  offers,
  heading,
  onBuy,
}: {
  offers: Offer[];
  heading: HeadingRef;
  onBuy: (pick: number, e: MouseEvent) => void;
}) {
  const row = 'flex items-baseline justify-between gap-3';
  return (
    <section aria-labelledby="clo-choose">
      <h2 id="clo-choose" ref={heading} tabIndex={-1} className={stageHeading}>
        Choose a CLO
      </h2>
      <p className={`mt-1 ${note}`}>
        Five managers launch a CLO today, each on a pool of {POOL_LOTS} loans
        from the same market. Buy the equity of one. You cannot sell it or
        switch later. Every manager and company is fictional.
      </p>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {offers.map(({ deal, shares, spread, industries, projected }, i) => (
          <li
            key={deal.id}
            className="flex flex-col rounded-lg border border-slate-200 bg-white p-4"
          >
            <h3 className="text-lg font-semibold">{deal.manager}</h3>
            <p className="mb-3 mt-1 text-pretty text-sm text-ink-muted">
              {deal.style}
            </p>
            <dl className="mt-auto space-y-1 text-sm tabular-nums">
              <div className={row}>
                <dt className="text-ink-muted">Senior fee</dt>
                <dd>{feeText(deal.input.seniorFee)}</dd>
              </div>
              <div className={row}>
                <dt className="text-ink-muted">Subordinated fee</dt>
                <dd>{feeText(deal.input.subFee)}</dd>
              </div>
              {shares.map(([rating, share]) => (
                <div key={rating} className={row}>
                  <dt className="text-ink-muted">Loans rated {rating}</dt>
                  <dd>{percent(share, 0)}</dd>
                </div>
              ))}
              <div className={row}>
                <dt className="text-ink-muted">Average spread</dt>
                <dd>SOFR + {percent(spread, 2)}</dd>
              </div>
              <div className={row}>
                <dt className="text-ink-muted">Industries</dt>
                <dd>
                  {industries} of {INDUSTRIES.length}
                </dd>
              </div>
              <div
                className={`${row} border-t border-slate-200 pt-2 font-semibold`}
              >
                <dt>Projected return</dt>
                <dd>{cutPercent(projected)} a year</dd>
              </div>
            </dl>
            <button
              type="button"
              aria-label={`Buy this equity: ${deal.manager}`}
              onClick={(e) => onBuy(i, e)}
              className={`${primary} mt-4 self-start`}
            >
              Buy this equity
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Hold({
  offer,
  run,
  actions,
  nameOf,
  heading,
  onAdvance,
  onDecide,
}: {
  offer: Offer;
  /** The chosen deal from the launch to the quarter reached, and no later. */
  run: DealRun;
  actions: EquityAction[];
  nameOf: (loanId: string) => string;
  heading: HeadingRef;
  onAdvance: (quarters: number, e: MouseEvent) => void;
  onDecide: (kind: EquityAction['kind'], e?: MouseEvent) => void;
}) {
  const { deal } = offer;
  const records = run.quarters;
  const q = run.quarter;
  const record = records[q];
  const interest = record.payments.toEquity;
  const principal = record.principal.toEquity;
  const defaulted = defaultsIn(record).map((e) => nameOf(e.loanId));
  const defaultedSoFar = sum(records.map((r) => defaultsIn(r).length));
  const loans = (n: number) => `${n} ${pluralize(n, 'loan')}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="mr-auto" aria-live="polite">
          <h2 ref={heading} tabIndex={-1} className={stageHeading}>
            Quarter {q} of {run.end}
          </h2>
          <p className="mt-1 max-w-measure text-pretty text-sm">
            The economy:{' '}
            {record.state === 'recession' ? (
              <>
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                  Recession
                </span>{' '}
                Defaults and downgrades are more likely.
              </>
            ) : (
              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-medium text-emerald-900">
                Normal
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={(e) => onAdvance(1, e)}
          className={primary}
        >
          Next quarter
        </button>
        <button
          type="button"
          onClick={(e) => onAdvance(4, e)}
          className={outline}
        >
          Next year
        </button>
        <button
          type="button"
          onClick={(e) => onAdvance(LONGEST, e)}
          className={secondary}
        >
          Skip to the end
        </button>
      </div>

      <section aria-labelledby="clo-equity">
        <h3 id="clo-equity" className="text-lg font-semibold">
          Your equity: {deal.manager}
        </h3>
        <p className={`mt-1 ${note}`}>
          {deal.style} Senior fee {feeText(deal.input.seniorFee)}, subordinated
          fee {feeText(deal.input.subFee)}.{' '}
          {q <= run.reinvestEnd
            ? `Through quarter ${run.reinvestEnd} the cash from loans that repay buys new loans.`
            : `Since quarter ${run.reinvestEnd + 1} the cash from loans that repay retires the notes from AAA down. In quarter ${run.end} the loans still held are sold and the deal ends.`}
        </p>
        <Figures
          items={[
            [
              'Cash to the equity this quarter',
              money(interest + principal, 2),
              principal > 0
                ? `${money(interest, 2)} of interest and ${money(principal, 2)} of principal`
                : record.tests.some((t) => !t.pass)
                  ? 'A test failed: see where the interest went, below'
                  : 'Interest left after the notes and the fees',
            ],
            [
              'Cash to the equity so far',
              money(sum(records.map(cashTo)), 2),
              `The equity cost ${money(EQUITY, 0)} at launch`,
            ],
            [
              'Defaults this quarter',
              loans(defaulted.length),
              `Each loan is ${money(LOT, 0)} of the ${money(POOL, 0)} pool`,
            ],
            ['Defaults so far', loans(defaultedSoFar)],
          ]}
        />
        {defaulted.length > 0 && (
          <p className="mt-3 max-w-measure text-pretty text-sm">
            <span className="font-medium">Defaulted this quarter:</span>{' '}
            {defaulted.join(', ')}
          </p>
        )}
        <p className={`mt-3 ${note}`}>
          These amounts are paid to the whole {money(EQUITY, 0)} of equity.
          However much of it you bought, your return is the equity's return.
        </p>
      </section>

      <EquityDecisions run={run} actions={actions} onDecide={onDecide} />

      <section aria-labelledby="clo-payments">
        <h3 id="clo-payments" className="text-lg font-semibold">
          Payments and tests
        </h3>
        <p className={`mb-4 mt-1 ${note}`}>
          In the tests a loan counts at par, cash in full and a defaulted loan
          at its expected recovery. CCC loans above {percent(CCC_LIMIT)} of the
          pool count at their market price instead of par. The senior and
          subordinated fees are paid before the equity. The incentive fee, the
          same for all five managers, is paid only once the equity has earned{' '}
          {percent(INCENTIVE.hurdle, 0)} a year since launch: from then on the
          manager takes {percent(INCENTIVE.share, 0)} of the cash that would
          otherwise go to the equity.
        </p>
        <QuarterReport record={record} />
      </section>
    </>
  );
}

function Results({
  offers,
  ended,
  mine: held,
  actions,
  pick,
  heading,
}: {
  offers: Offer[];
  /** The five CLOs run with no decisions. */
  ended: Ended[];
  /** The pick run with the student's decisions. */
  mine: Ended;
  actions: EquityAction[];
  pick: number;
  heading: HeadingRef;
}) {
  // The five CLOs as they ended: the pick with the student's decisions.
  const runs = ended.map((e, i) => (i === pick ? held : e));
  const decided = actions.length > 0;
  /** The pick with no decisions, shown when the student made any. */
  const alone = ended[pick];
  const last = Math.max(...runs.map((r) => r.result.equityCash.length - 1));
  const endQuarter = held.result.equityCash.length - 1;
  // Cash paid to each equity from the launch to the end of each quarter.
  const chart = useMemo(() => {
    const lines = decided ? [...runs, alone] : runs;
    const paid = lines.map(() => 0);
    return Array.from({ length: last + 1 }, (_, q) => {
      const point: Record<string, number> = { quarter: q };
      lines.forEach(({ result }, i) => {
        paid[i] += result.equityCash[q] ?? 0;
        // A line stops where its deal ended.
        if (q < result.equityCash.length) point[`clo${i}`] = paid[i];
      });
      return point;
    });
  }, [runs, alone, decided, last]);

  const rows = offers.map(({ deal, projected }, i) => ({
    i,
    deal,
    projected,
    irr: runs[i].result.equityIrr,
    cash: sum(runs[i].result.equityCash),
  }));
  const mine = rows[pick];
  // Returns that read the same on the page count as a tie.
  const shown = returnText(mine.irr);
  const higher = rows.filter(
    (r) => r.irr > mine.irr && returnText(r.irr) !== shown,
  ).length;
  const tied = rows.filter(
    (r) => r.i !== pick && returnText(r.irr) === shown,
  ).length;
  const place =
    tied === 0
      ? PLACES[higher]
      : higher + tied === rows.length - 1
        ? 'tied for the lowest'
        : `tied for ${PLACES[higher]}`;
  const ranked = [...rows].sort((a, b) => b.irr - a.irr);
  // One economy hit all five over the 32 quarters they all could run; a
  // deal that was reset ran on past them.
  const inRecession = (records: QuarterRecord[]) =>
    records.filter((r) => r.state === 'recession').length;
  const recessions = inRecession(alone.quarters.slice(1, QUARTERS + 1));
  const later = held.quarters.slice(QUARTERS + 1);
  const laterRecessions = inRecession(later);
  const label = (r: (typeof rows)[number]) =>
    r.i === pick ? `${r.deal.manager} (your pick)` : r.deal.manager;
  const th = 'px-3 py-2 font-semibold';
  const td = 'px-3 py-2 text-right align-top';

  return (
    <>
      <section aria-labelledby="clo-results">
        <h2
          id="clo-results"
          ref={heading}
          tabIndex={-1}
          className={stageHeading}
        >
          How the five CLOs ended
        </h2>
        <p className="mt-2 max-w-measure text-pretty">
          You bought the equity of {mine.deal.manager}
          {decided ? `, then ${decisionsText(actions)}` : ''}. Its return was{' '}
          <strong className="text-heading">{shown} a year</strong>, {place} of
          the five: the equity cost {money(EQUITY, 0)} and was paid{' '}
          {money(mine.cash)} over {endQuarter} quarters.
        </p>
        {decided ? (
          <p className="mt-2 max-w-measure text-pretty">
            With no decisions it would have returned{' '}
            <strong className="text-heading">
              {returnText(alone.result.equityIrr)} a year
            </strong>
            , paid {money(sum(alone.result.equityCash))} over {QUARTERS}{' '}
            quarters.
          </p>
        ) : (
          <p className={`mt-2 ${note}`}>
            You made no decisions as the equity, so your CLO ran as its manager
            set it up.
          </p>
        )}
        <p className={`mt-2 ${note}`}>
          {recessions === 0
            ? `The economy stayed normal for all ${QUARTERS} quarters of the deals.`
            : `The economy was in a recession in ${recessions} of the ${QUARTERS} quarters of the deals.`}{' '}
          The same economy hit all five CLOs.
          {later.length > 0 &&
            ` Your CLO ran on to quarter ${endQuarter}, ${laterRecessions === 0 ? 'with no recession in those' : `with a recession in ${laterRecessions} of those`} ${later.length} quarters.`}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <caption className="pb-2 text-left text-sm font-semibold text-heading">
              The equity of each CLO, highest return first
              {decided ? ', yours with your decisions' : ''}
            </caption>
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50">
                <th scope="col" className={`${th} text-left`}>
                  Manager
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Projected at launch
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Return a year
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Total cash to the equity
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {ranked.map((r) => (
                <tr
                  key={r.deal.id}
                  className={`border-b border-slate-200 ${r.i === pick ? 'bg-accent-soft' : ''}`}
                >
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <span className="font-medium">{r.deal.manager}</span>
                    {r.i === pick && (
                      <span className="ml-2 rounded bg-accent px-1.5 py-0.5 text-xs font-medium text-white">
                        Your pick
                      </span>
                    )}
                    <span className="mt-0.5 block max-w-measure text-pretty text-xs text-ink-muted">
                      {r.deal.style}
                    </span>
                  </th>
                  <td className={td}>{cutPercent(r.projected)}</td>
                  <td className={`${td} font-semibold`}>{returnText(r.irr)}</td>
                  <td className={td}>{money(r.cash)}</td>
                </tr>
              ))}
              {decided && (
                <tr className="border-b border-slate-200 text-ink-muted">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <span className="font-medium">
                      Your CLO if you had done nothing
                    </span>
                    <span className="mt-0.5 block max-w-measure text-pretty text-xs">
                      {mine.deal.manager}, with no call, refinancing or reset.
                    </span>
                  </th>
                  <td className={td}>{cutPercent(mine.projected)}</td>
                  <td className={`${td} font-semibold`}>
                    {returnText(alone.result.equityIrr)}
                  </td>
                  <td className={td}>{money(sum(alone.result.equityCash))}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className={`mt-3 ${note}`}>
          A return is the equity's internal rate of return: the yearly rate at
          which the cash it was paid is worth the {money(EQUITY, 0)} it cost. An
          equity that was never paid anything shows {percent(-1, 0)}. The
          projection is the base case on each card: normal times last, with no
          recession, no downgrade and no trading, so most games pay less.
        </p>
      </section>

      <section aria-labelledby="clo-chart">
        <h3 id="clo-chart" className="text-lg font-semibold">
          Cash paid to each equity, added up quarter by quarter
        </h3>
        <ChartFrame
          description={`Cumulative cash paid to the equity of each of the five CLOs, by quarter${decided ? ', and to your CLO had you made no decisions' : ''}.`}
          summary={`Return a year on each equity: ${rows.map((r) => `${label(r)} ${returnText(r.irr)}`).join('; ')}${decided ? `; your CLO with no decisions ${returnText(alone.result.equityIrr)}` : ''}.`}
        >
          <div className="mt-3 h-96">
            <ResponsiveContainer>
              <LineChart
                data={chart}
                margin={{ top: 8, right: 16, bottom: 20, left: 8 }}
              >
                <CartesianGrid
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 3"
                />
                <XAxis
                  dataKey="quarter"
                  type="number"
                  domain={[0, last]}
                  ticks={yearEnds(last)}
                  fontSize={12}
                  label={{
                    value: 'Quarter',
                    position: 'insideBottom',
                    offset: -12,
                    fontSize: 12,
                  }}
                />
                <YAxis
                  width={56}
                  fontSize={12}
                  tickFormatter={(v: number) => `$${v}M`}
                />
                <Tooltip
                  formatter={(v: number) => money(v)}
                  labelFormatter={(quarter) => `Quarter ${quarter}`}
                />
                <Legend verticalAlign="top" />
                <ReferenceLine
                  y={EQUITY}
                  // Keep the cost on the chart when every equity ends below it.
                  // Recharts 2 matches this line to the axis by its own
                  // props, which under React 19 lack the default axis id.
                  ifOverflow="extendDomain"
                  yAxisId={0}
                  stroke="var(--chart-ref)"
                  strokeDasharray="6 4"
                  label={{
                    value: `What the equity cost: ${money(EQUITY, 0)}`,
                    position: 'insideTopLeft',
                    fontSize: 12,
                  }}
                />
                {rows.map((r) => (
                  <Line
                    key={r.deal.id}
                    type="linear"
                    dataKey={`clo${r.i}`}
                    name={label(r)}
                    stroke={SERIES[r.i]}
                    strokeWidth={r.i === pick ? 4 : 1.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
                {decided && (
                  <Line
                    type="linear"
                    dataKey={`clo${runs.length}`}
                    name="Your CLO if you had done nothing"
                    stroke={SERIES[pick]}
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
        <p className={`mt-2 ${note}`}>
          The thick line is your pick
          {decided
            ? ', and the thin dashed line of the same color is your pick had you made no decisions'
            : ''}
          . The dashed gray line is what the equity cost: an equity whose line
          ends above it got back more than it paid. A line that goes flat is an
          equity that was paid nothing in those quarters, because a test failed
          or the interest ran out before it.
        </p>
      </section>

      <section aria-labelledby="clo-last">
        <h3 id="clo-last" className="text-lg font-semibold">
          The last quarter of your CLO
        </h3>
        <p className={`mb-4 mt-1 ${note}`}>
          {held.quarters[endQuarter].action === 'call'
            ? `In quarter ${endQuarter} you called the deal: every loan was sold at its price.`
            : `In quarter ${endQuarter} the loans still held were sold at their prices.`}{' '}
          That cash repaid the notes first, and the rest went to the equity.
        </p>
        <QuarterReport record={held.quarters[endQuarter]} />
      </section>
    </>
  );
}

export default function InvestorGame() {
  const { save, storageOk, heading, change, stray, newStage, newGame } =
    useSavedGame({
      key: INVESTOR_KEY,
      parse: parseInvestorSave,
      settled,
      fresh: freshGame,
      stageOf: (s) =>
        s.pick === null
          ? 'choose'
          : s.quarter >= endOf(s.actions)
            ? 'results'
            : 'hold',
    });

  const seed = save?.seed;
  const bought = save != null && save.pick !== null;
  const game = useMemo(
    () => (seed === undefined ? null : gameOf(seed)),
    [seed],
  );
  // The five deals with no decisions are run once a game, when the equity
  // is bought, for the results. Until the end the page shows only the
  // pick, with the student's decisions, up to the quarter reached.
  const ended = useMemo(
    () =>
      game && seed !== undefined && bought ? runAll(seed, game.offers) : null,
    [game, seed, bought],
  );
  const held = useMemo(
    () =>
      game && save && bought ? heldRun(save, game.offers, save.quarter) : null,
    [game, save, bought],
  );

  function buy(pick: number, e: MouseEvent) {
    if (stray(e)) return;
    change((now) => {
      if (now.pick !== null) return null;
      newStage();
      return { ...now, pick, quarter: 1 };
    });
  }

  function advance(quarters: number, e: MouseEvent) {
    // The second click of a double click would move one more quarter.
    if (stray(e) || e.detail > 1) return;
    change((now) => {
      const end = endOf(now.actions);
      if (now.pick === null || now.quarter >= end) return null;
      const quarter = Math.min(now.quarter + quarters, end);
      if (quarter === end) newStage();
      return { ...now, quarter };
    });
  }

  /** Call, refinance or reset at the end of the quarter reached. */
  function decide(kind: EquityAction['kind'], e?: MouseEvent) {
    // A second click before the page redraws would decide twice.
    if (e && (stray(e) || e.detail > 1)) return;
    change((now) => {
      if (now.pick === null || !game) return null;
      if (now.actions.some((a) => a.quarter === now.quarter)) return null;
      const { options } = heldRun(now, game.offers, now.quarter);
      if (!options || options[kind].refusal !== null) return null;
      if (kind === 'call') newStage();
      return {
        ...now,
        actions: [...now.actions, { quarter: now.quarter, kind }],
      };
    });
  }

  if (!save || !game) return <SettingUp />;

  const { pick } = save;
  return (
    <GameFrame storageOk={storageOk} seed={save.seed} onNewGame={newGame}>
      {pick === null || !ended || !held ? (
        <Choose offers={game.offers} heading={heading} onBuy={buy} />
      ) : held.result ? (
        <Results
          offers={game.offers}
          ended={ended}
          mine={{ quarters: held.quarters, result: held.result }}
          actions={save.actions}
          pick={pick}
          heading={heading}
        />
      ) : (
        <Hold
          offer={game.offers[pick]}
          run={held}
          actions={save.actions}
          nameOf={game.nameOf}
          heading={heading}
          onAdvance={advance}
          onDecide={decide}
        />
      )}
    </GameFrame>
  );
}
