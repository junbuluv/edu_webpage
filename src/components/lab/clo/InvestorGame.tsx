import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, RefObject } from 'react';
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
import { CCC_LIMIT, EQUITY, INCENTIVE, LOT, POOL } from '@lib/clo/deal';
import {
  INDUSTRIES,
  QUARTERS,
  REINVEST_QUARTERS,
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
  projectEquityReturn,
  runDeal,
  type DealResult,
  type QuarterRecord,
} from '@lib/clo/simulate';
import { pluralize } from '@lib/text/plural';
import { money, percent } from './format';
import QuarterReport from './QuarterReport';

// "Play the equity investor": compare five ready-made CLOs, buy the equity
// of one at launch, hold it through the deal's 32 quarters, then see how
// all five did in the same economy. Only the seed, the pick and the quarter
// reached are kept, in this browser; the deals are replayed from the seed.

const RATINGS: readonly Rating[] = ['BB', 'B', 'CCC'];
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
/** The chart marks the end of each year. */
const YEAR_ENDS = Array.from({ length: QUARTERS / 4 + 1 }, (_, i) => i * 4);

const primary =
  'rounded bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-50';
const outline =
  'rounded border border-accent bg-white px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/5 disabled:opacity-50';
const secondary =
  'rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-ink hover:border-accent disabled:opacity-50';
const small =
  'rounded border border-slate-300 bg-white px-2 py-1 text-sm text-ink hover:border-accent disabled:opacity-50';
/** A heading that takes focus when the game moves to a new stage. */
const stageHeading =
  'rounded text-xl font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40';
// `text-pretty` keeps a single word from being left alone on a last line;
// these notes hold names and amounts, so their line breaks vary.
const note = 'max-w-measure text-pretty text-sm text-ink-muted';

type HeadingRef = RefObject<HTMLHeadingElement | null>;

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

/** A ready-made CLO run to the end of quarter 32. */
interface Ended {
  quarters: QuarterRecord[];
  result: DealResult;
}

const freshGame = (): InvestorSave => ({
  v: 1,
  seed: newSeed(),
  pick: null,
  quarter: 0,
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

/** All five deals run to the end, in the one economy the seed draws. */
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
/** A projected return cut to one decimal, so it never reads above itself. */
const cutPercent = (rate: number) => percent(Math.floor(rate * 1000) / 1000);
/** An equity's return a year; one that was never paid reads "-100%". */
const returnText = (rate: number) =>
  rate === -1 ? percent(rate, 0) : percent(rate);
/** A fee as the cards and the page write it. */
const feeText = (fee: number) => `${percent(fee, 2)} a year`;

function Figures({
  items,
}: {
  items: [label: string, value: string, detail?: string][];
}) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map(([label, value, detail]) => (
        <div
          key={label}
          className="rounded-lg border border-slate-200 bg-white p-3"
        >
          <dt className="text-xs font-medium text-ink-muted">{label}</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
          {detail && (
            <dd className="text-pretty text-xs text-ink-muted">{detail}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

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
        Five managers launch a CLO today, each on a pool of {POOL / LOT} loans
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
  records,
  nameOf,
  heading,
  onAdvance,
}: {
  offer: Offer;
  /** The chosen deal from the launch to the quarter reached, and no later. */
  records: QuarterRecord[];
  nameOf: (loanId: string) => string;
  heading: HeadingRef;
  onAdvance: (quarters: number, e: MouseEvent) => void;
}) {
  const { deal } = offer;
  const q = records.length - 1;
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
            Quarter {q} of {QUARTERS}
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
          onClick={(e) => onAdvance(QUARTERS, e)}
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
          {q <= REINVEST_QUARTERS
            ? `Through quarter ${REINVEST_QUARTERS} the cash from loans that repay buys new loans.`
            : `Since quarter ${REINVEST_QUARTERS + 1} the cash from loans that repay retires the notes from AAA down. In quarter ${QUARTERS} the loans still held are sold and the deal ends.`}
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
  pick,
  heading,
}: {
  offers: Offer[];
  ended: Ended[];
  pick: number;
  heading: HeadingRef;
}) {
  // Cash paid to each equity from the launch to the end of each quarter.
  const chart = useMemo(() => {
    const paid = ended.map(() => 0);
    return Array.from({ length: QUARTERS + 1 }, (_, q) => {
      const point: Record<string, number> = { quarter: q };
      ended.forEach(({ result }, i) => {
        paid[i] += result.equityCash[q] ?? 0;
        point[`clo${i}`] = paid[i];
      });
      return point;
    });
  }, [ended]);

  const rows = offers.map(({ deal, projected }, i) => ({
    i,
    deal,
    projected,
    irr: ended[i].result.equityIrr,
    cash: sum(ended[i].result.equityCash),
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
  // One economy hit all five, so any deal's records tell its story.
  const recessions = ended[pick].quarters.filter(
    (r) => r.state === 'recession',
  ).length;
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
          You bought the equity of {mine.deal.manager}. Its return was{' '}
          <strong className="text-heading">{shown} a year</strong>, {place} of
          the five: the equity cost {money(EQUITY, 0)} and was paid{' '}
          {money(mine.cash)} over the {QUARTERS / 4} years.
        </p>
        <p className={`mt-2 ${note}`}>
          {recessions === 0
            ? `The economy stayed normal for all ${QUARTERS} quarters.`
            : `The economy was in a recession in ${recessions} of the ${QUARTERS} quarters.`}{' '}
          The same economy hit all five CLOs.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <caption className="pb-2 text-left text-sm font-semibold text-heading">
              The equity of each CLO, highest return first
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
            </tbody>
          </table>
        </div>
        <p className={`mt-3 ${note}`}>
          A return is the equity's internal rate of return: the yearly rate at
          which the cash it was paid is worth the {money(EQUITY, 0)} it cost. An
          equity that was never paid anything shows {percent(-1, 0)}. The
          projection is the base case on each card: no recession and no trading.
        </p>
      </section>

      <section aria-labelledby="clo-chart">
        <h3 id="clo-chart" className="text-lg font-semibold">
          Cash paid to each equity, added up quarter by quarter
        </h3>
        <ChartFrame
          description="Cumulative cash paid to the equity of each of the five CLOs, by quarter."
          summary={`Return a year on each equity: ${rows.map((r) => `${label(r)} ${returnText(r.irr)}`).join('; ')}.`}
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
                  domain={[0, QUARTERS]}
                  ticks={YEAR_ENDS}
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
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
        <p className={`mt-2 ${note}`}>
          The thick line is your pick. The dashed line is what the equity cost:
          an equity whose line ends above it got back more than it paid. A line
          that goes flat is an equity that was paid nothing in those quarters,
          because a test failed or the interest ran out before it.
        </p>
      </section>

      <section aria-labelledby="clo-last">
        <h3 id="clo-last" className="text-lg font-semibold">
          The last quarter of your CLO
        </h3>
        <p className={`mb-4 mt-1 ${note}`}>
          In quarter {QUARTERS} the loans still held were sold at their prices.
          That cash repaid the notes first, and the rest went to the equity.
        </p>
        <QuarterReport record={ended[pick].quarters[QUARTERS]} />
      </section>
    </>
  );
}

/** "New game", which asks before it erases the game on the page. */
function NewGame({ onConfirm }: { onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  const start = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const clicked = useRef(false);
  // Follow the buttons as they swap, but never take focus as the page loads.
  useEffect(() => {
    if (clicked.current) (asking ? keep : start).current?.focus();
  }, [asking]);

  if (!asking)
    return (
      <button
        ref={start}
        type="button"
        onClick={() => {
          clicked.current = true;
          setAsking(true);
        }}
        className={secondary}
      >
        New game
      </button>
    );
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      Erase this game and start a new one?
      <button
        type="button"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
        className="rounded border border-red-300 bg-white px-2 py-1 text-red-700 hover:bg-red-50"
      >
        Yes, new game
      </button>
      <button
        ref={keep}
        type="button"
        onClick={() => setAsking(false)}
        className={small}
      >
        Keep this game
      </button>
    </p>
  );
}

export default function InvestorGame() {
  const [save, setSave] = useState<InvestorSave | null>(null);
  const [storageOk, setStorageOk] = useState(true);
  // The game as of the last change, so that two clicks before the page
  // redraws both count.
  const latest = useRef<InvestorSave | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  // True from a click that changes the stage until the next fresh click.
  const staged = useRef(false);

  function persist(next: InvestorSave) {
    latest.current = next;
    setSave(next);
    try {
      window.localStorage.setItem(INVESTOR_KEY, JSON.stringify(next));
      setStorageOk(true);
    } catch {
      setStorageOk(false);
    }
  }

  useEffect(() => {
    let saved: InvestorSave | null = null;
    try {
      const text = window.localStorage.getItem(INVESTOR_KEY);
      saved = text ? parseInvestorSave(JSON.parse(text)) : null;
    } catch {
      // Storage that cannot be read, or text that is not JSON: a fresh game.
    }
    persist(saved ? settled(saved) : freshGame());
  }, []);

  const seed = save?.seed;
  const bought = save != null && save.pick !== null;
  const game = useMemo(
    () => (seed === undefined ? null : gameOf(seed)),
    [seed],
  );
  // The five deals are run once a game, when the equity is bought. Until
  // the end the page shows one of them, and only up to the quarter reached.
  const ended = useMemo(
    () =>
      game && seed !== undefined && bought ? runAll(seed, game.offers) : null,
    [game, seed, bought],
  );

  // When a click moves the game to a new stage, the old buttons are gone:
  // put focus, and so the view, on the new stage's heading. Never on load.
  const stage = !bought
    ? 'choose'
    : save.quarter >= QUARTERS
      ? 'results'
      : 'hold';
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    heading.current?.focus();
  }, [stage, seed]);

  /** Change the game from its latest state; `next` returns null to refuse. */
  function change(next: (now: InvestorSave) => InvestorSave | null) {
    const now = latest.current;
    const after = now && next(now);
    if (after) persist(after);
  }

  /**
   * Whether a click is the second click of a double click whose first click
   * changed the stage. The page under the pointer is new by then, so that
   * click must not press whatever button now lies there.
   */
  function stray(e: MouseEvent): boolean {
    if (e.detail <= 1) staged.current = false;
    return staged.current;
  }

  function newStage() {
    moveFocus.current = true;
    staged.current = true;
  }

  function buy(pick: number, e: MouseEvent) {
    if (stray(e)) return;
    change((now) => {
      if (now.pick !== null) return null;
      newStage();
      return { ...now, pick, quarter: 1 };
    });
  }

  function advance(quarters: number, e: MouseEvent) {
    if (stray(e)) return;
    change((now) => {
      if (now.pick === null || now.quarter >= QUARTERS) return null;
      const quarter = Math.min(now.quarter + quarters, QUARTERS);
      if (quarter === QUARTERS) newStage();
      return { ...now, quarter };
    });
  }

  function newGame() {
    newStage();
    persist(freshGame());
  }

  if (!save || !game)
    return <p className="text-sm text-ink-muted">Setting up your game…</p>;

  const { pick } = save;
  return (
    <div className="space-y-8">
      {!storageOk && (
        <p className="max-w-measure rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          This browser is not saving your game (storage is blocked or full). It
          will reset when you leave the page.
        </p>
      )}
      {pick === null || !ended ? (
        <Choose offers={game.offers} heading={heading} onBuy={buy} />
      ) : save.quarter >= QUARTERS ? (
        <Results
          offers={game.offers}
          ended={ended}
          pick={pick}
          heading={heading}
        />
      ) : (
        <Hold
          offer={game.offers[pick]}
          records={ended[pick].quarters.slice(0, save.quarter + 1)}
          nameOf={game.nameOf}
          heading={heading}
          onAdvance={advance}
        />
      )}
      <div className="border-t border-slate-200 pt-4">
        <NewGame key={save.seed} onConfirm={newGame} />
      </div>
    </div>
  );
}
