import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import {
  CCC_LIMIT,
  EQUITY,
  FEES,
  INCENTIVE,
  LOT,
  MANAGER_STAKE,
  POOL,
  SOFR,
} from '@lib/clo/deal';
import {
  INDUSTRIES,
  QUARTERS,
  REINVEST_QUARTERS,
  type Rating,
  type Status,
} from '@lib/clo/economy';
import { universe } from '@lib/clo/loans';
import {
  MANAGER_KEY,
  MAX_TRADES,
  newSeed,
  parseManagerSave,
  type ManagerSave,
} from '@lib/clo/save';
import {
  LAUNCH_HURDLE,
  fillTypical,
  poolError,
  projectEquityReturn,
  runDeal,
  tradeError,
  type DealInput,
  type DealResult,
  type DealRun,
  type Holding,
  type LoanEvent,
  type Trade,
} from '@lib/clo/simulate';
import { pluralize } from '@lib/text/plural';
import { money, percent } from './format';
import QuarterReport from './QuarterReport';

// "Play the CLO manager": build a pool of 50 loans, set two fees, launch if
// equity buyers would expect 12% a year, trade through 16 quarters, then see
// the fees, the stake and the equity's return. Only the seed and the
// player's decisions are kept, in this browser; the whole deal is replayed
// from them on every change.

/** A pool is 50 lots of $10M. */
const POOL_LOTS = POOL / LOT;
/** Fees move in steps of 0.05% of the pool a year: 5 basis points. */
const FEE_STEP_BP = 5;
const RATINGS: readonly Rating[] = ['BB', 'B', 'CCC'];
const TRADE_LIMIT = `This game has reached its limit of ${MAX_TRADES.toLocaleString('en-US')} trades. You can still move through the quarters.`;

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

type Change = (next: (now: ManagerSave) => ManagerSave | null) => void;
type HeadingRef = RefObject<HTMLHeadingElement | null>;
/** What the last trade did, shown above the table it was made in. */
interface Message {
  side: Trade['side'];
  ok: boolean;
  text: string;
}

const freshGame = (): ManagerSave => ({
  v: 1,
  seed: newSeed(),
  loanIds: [],
  seniorFee: FEES.senior.default,
  subFee: FEES.sub.default,
  launched: false,
  quarter: 0,
  trades: [],
});

/**
 * A saved game at a quarter this page can show: a launched deal is played
 * from quarter 1 to 16, then jumps to the end at 32.
 */
function settled(save: ManagerSave): ManagerSave {
  if (!save.launched) return save;
  const quarter =
    save.quarter > REINVEST_QUARTERS ? QUARTERS : Math.max(1, save.quarter);
  return quarter === save.quarter ? save : { ...save, quarter };
}

const inputOf = (save: ManagerSave): DealInput => ({
  seed: save.seed,
  loanIds: save.loanIds,
  seniorFee: save.seniorFee,
  subFee: save.subFee,
  trades: save.trades,
});

/** The loans on offer at launch: what an empty deal could buy in quarter 0. */
const launchMenu = (seed: number): Holding[] =>
  runDeal(
    {
      seed,
      loanIds: [],
      seniorFee: FEES.senior.default,
      subFee: FEES.sub.default,
      trades: [],
    },
    0,
  ).menu;

/**
 * The two launch checks, the same ones a saved game must pass to load: the
 * pool is complete and within its limits, and equity buyers are projected
 * at least 12% a year. The projection is given only for a complete pool.
 */
function launchTest(save: ManagerSave) {
  const problem = poolError(save.seed, save.loanIds);
  const projected =
    problem === null
      ? projectEquityReturn(
          save.seed,
          save.loanIds,
          save.seniorFee,
          save.subFee,
        )
      : null;
  return {
    problem,
    projected,
    ready: projected !== null && projected >= LAUNCH_HURDLE,
  };
}

/** A fee as whole basis points: 0.0035 is 35. */
const toBp = (fee: number) => Math.round(fee * 10000);
/**
 * The fee a slider position stands for. A whole number of basis points
 * over 10,000 gives the exact decimal (0.0035, not 0.00350000000000001)
 * that the saved-game check accepts.
 */
function feeFromBp(bp: number, range: { min: number; max: number }): number {
  const snapped = Math.round(bp / FEE_STEP_BP) * FEE_STEP_BP;
  return Math.min(range.max, Math.max(range.min, snapped / 10000));
}

/** A projected return cut to one decimal, so 11.96% never reads as 12.0%. */
const cutPercent = (rate: number) => percent(Math.floor(rate * 1000) / 1000);
// Amounts in the trading panel are rounded the way the trade refusals
// round them: a cost up, cash and sale proceeds down. So a lot that costs a
// little more than the cash never reads as the same amount, and a lot is
// quoted the same whether its purchase is refused or made.
const down = (x: number) => Math.floor(Math.max(0, x) * 10 + 1e-6) / 10;
const up = (x: number) => Math.ceil(x * 10 - 1e-6) / 10;
/** What a lot costs to buy, or brings in when sold. */
const worth = (h: Holding) => (h.price * h.par) / 100;
const signedMoney = (x: number) => {
  const text = money(x);
  return text.startsWith('-') || text === money(0) ? text : `+${text}`;
};

/** The figures a manager watches on a set of loans. */
function describe(held: Holding[]) {
  const live = held.filter((h) => h.status !== 'D');
  const perIndustry = INDUSTRIES.map(
    (_, i) => live.filter((h) => h.loan.industry === i).length,
  );
  const most = Math.max(...perIndustry);
  const crowded = INDUSTRIES.filter((_, i) => perIndustry[i] === most);
  return {
    live: live.length,
    defaulted: held.length - live.length,
    cost: held.reduce((sum, h) => sum + worth(h), 0),
    /** CCC par as a share of the $500M pool, as the tests measure it. */
    cccShare: (live.filter((h) => h.status === 'CCC').length * LOT) / POOL,
    largest: `${most} ${pluralize(most, 'loan')}`,
    largestNote:
      most === 0
        ? 'At most 7 in one industry'
        : `${crowded.length > 2 ? `${crowded[0]} and ${crowded.length - 1} others` : crowded.join(' and ')}. At most 7.`,
  };
}

function useLoanFilter() {
  const [rating, setRating] = useState<Rating | 'all'>('all');
  const [industry, setIndustry] = useState(-1);
  const shown = (rows: Holding[]) =>
    rows.filter(
      (h) =>
        (rating === 'all' || h.status === rating) &&
        (industry < 0 || h.loan.industry === industry),
    );
  return { rating, setRating, industry, setIndustry, shown };
}

function Filters({
  rating,
  setRating,
  industry,
  setIndustry,
}: ReturnType<typeof useLoanFilter>) {
  const select = 'mt-1 rounded border border-slate-300 bg-white px-3 py-2';
  return (
    <>
      <label className="flex flex-col text-sm">
        <span className="font-medium">Rating</span>
        <select
          value={rating}
          onChange={(e) => setRating(e.target.value as Rating | 'all')}
          className={select}
        >
          <option value="all">All ratings</option>
          {RATINGS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col text-sm">
        <span className="font-medium">Industry</span>
        <select
          value={industry}
          onChange={(e) => setIndustry(Number(e.target.value))}
          className={select}
        >
          <option value={-1}>All industries</option>
          {INDUSTRIES.map((name, i) => (
            <option key={name} value={i}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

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
          {detail && <dd className="text-xs text-ink-muted">{detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

function RatingBadge({ status }: { status: Status }) {
  if (status === 'D')
    return (
      <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-900">
        Defaulted
      </span>
    );
  if (status === 'CCC')
    return (
      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
        CCC
      </span>
    );
  return status;
}

/** A scrolling table of loans with one button a row. */
function LoanTable({
  caption,
  rows,
  empty,
  rowClass,
  actionHeading,
  action,
}: {
  caption: string;
  rows: Holding[];
  /** What to say when there are no rows. */
  empty: string;
  /** Classes that set a row apart: shaded in the pool, muted once traded. */
  rowClass?: (h: Holding) => string | undefined;
  actionHeading: string;
  action: (h: Holding) => ReactNode;
}) {
  if (rows.length === 0) return <p className={`mt-3 ${note}`}>{empty}</p>;
  const th =
    'sticky top-0 border-b border-slate-300 bg-slate-50 px-3 py-2 font-semibold';
  const td = 'border-b border-slate-200 px-3 py-2';
  return (
    <div className="mt-3 max-h-[26rem] overflow-auto rounded border border-slate-200">
      <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="text-left">
            <th scope="col" className={th}>
              Company
            </th>
            <th scope="col" className={th}>
              Industry
            </th>
            <th scope="col" className={th}>
              Rating
            </th>
            <th scope="col" className={`${th} text-right`}>
              Spread
            </th>
            <th scope="col" className={`${th} text-right`}>
              Price
            </th>
            <th scope="col" className={th}>
              {actionHeading}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.loan.id} className={rowClass?.(h)}>
              <th scope="row" className={`${td} text-left font-normal`}>
                {h.loan.name}
              </th>
              <td className={td}>{INDUSTRIES[h.loan.industry]}</td>
              <td className={td}>
                <RatingBadge status={h.status} />
              </td>
              <td className={`${td} whitespace-nowrap text-right tabular-nums`}>
                SOFR + {percent(h.loan.spread, 2)}
              </td>
              <td className={`${td} text-right tabular-nums`}>
                {h.price.toFixed(2)}
              </td>
              <td className={td}>{action(h)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FeeSlider({
  label,
  fee,
  range,
  onChange,
}: {
  label: string;
  fee: number;
  range: { min: number; max: number };
  onChange: (fee: number) => void;
}) {
  return (
    <div className="flex flex-col text-sm">
      <label className="flex flex-col">
        <span className="font-medium">
          {label}: <span className="text-accent">{percent(fee, 2)}</span>
        </span>
        <input
          type="range"
          min={toBp(range.min)}
          max={toBp(range.max)}
          step={FEE_STEP_BP}
          value={toBp(fee)}
          aria-valuetext={`${percent(fee, 2)} of the pool a year`}
          onChange={(e) => onChange(feeFromBp(Number(e.target.value), range))}
          className="mt-1 w-56"
        />
      </label>
      <span className="mt-1 text-xs text-ink-muted">
        {percent(range.min, 2)} to {percent(range.max, 2)} of the pool a year
      </span>
    </div>
  );
}

function Build({
  save,
  heading,
  change,
  onLaunch,
}: {
  save: ManagerSave;
  heading: HeadingRef;
  change: Change;
  onLaunch: () => void;
}) {
  const filter = useLoanFilter();
  const menu = useMemo(() => launchMenu(save.seed), [save.seed]);
  const picked = new Set(save.loanIds);
  const pool = describe(menu.filter((h) => picked.has(h.loan.id)));
  const full = save.loanIds.length >= POOL_LOTS;
  const rows = filter.shown(menu);
  const { problem, projected, ready } = launchTest(save);
  const atDefaults =
    save.seniorFee === FEES.senior.default && save.subFee === FEES.sub.default;
  /** Change the game while it is still being built. */
  const build = (next: (now: ManagerSave) => ManagerSave) =>
    change((now) => (now.launched ? null : next(now)));

  const toggle = (id: string) =>
    build((now) => {
      if (now.loanIds.includes(id))
        return { ...now, loanIds: now.loanIds.filter((x) => x !== id) };
      if (now.loanIds.length >= POOL_LOTS) return now;
      return { ...now, loanIds: [...now.loanIds, id] };
    });

  return (
    <>
      <section aria-labelledby="clo-pool">
        <h2 id="clo-pool" ref={heading} tabIndex={-1} className={stageHeading}>
          1. Build the loan pool
        </h2>
        <p className={`mt-1 ${note}`}>
          Pick {POOL_LOTS} loans of {money(LOT, 0)} each from the {menu.length}{' '}
          on offer. At most 7 may come from one industry (15% of the pool). Each
          loan pays SOFR, held at {percent(SOFR, 0)}, plus its spread. A price
          is per 100 of par. Every company is fictional.
        </p>
        <Figures
          items={[
            ['Loans picked', `${save.loanIds.length} of ${POOL_LOTS}`],
            [
              'Cost',
              money(pool.cost),
              `Of the ${money(POOL, 0)} the deal raises`,
            ],
            [
              'CCC loans',
              `${percent(pool.cccShare)} of the pool`,
              `Above ${percent(CCC_LIMIT)}, the tests count the extra at market price`,
            ],
            ['Largest industry', pool.largest, pool.largestNote],
          ]}
        />
        <div className="mt-4 flex flex-wrap items-end gap-4">
          <Filters {...filter} />
          <button
            type="button"
            disabled={full}
            onClick={() =>
              build((now) => ({
                ...now,
                loanIds: fillTypical(now.seed, now.loanIds),
              }))
            }
            className={primary}
          >
            Fill the rest
          </button>
          <button
            type="button"
            disabled={save.loanIds.length === 0}
            onClick={() => build((now) => ({ ...now, loanIds: [] }))}
            className={secondary}
          >
            Clear
          </button>
        </div>
        <p className={`mt-2 ${note}`}>
          "Fill the rest" completes the pool with a typical mix: mostly B loans,
          some BB and a few CCC, taking the highest spread for the price first.
        </p>
        <p className={`mt-3 ${note}`}>
          Showing {rows.length} of {menu.length} loans. Loans in your pool are
          shaded.
          {full && ' The pool is full: remove a loan to add another.'}
        </p>
        <LoanTable
          caption="Loans on offer at launch"
          rows={rows}
          empty="No loan on offer matches both filters."
          rowClass={(h) =>
            picked.has(h.loan.id) ? 'bg-accent-soft' : undefined
          }
          actionHeading="Your pool"
          action={(h) => {
            const inPool = picked.has(h.loan.id);
            return (
              <button
                type="button"
                disabled={!inPool && full}
                aria-label={`${inPool ? 'Remove' : 'Add'} ${h.loan.name}`}
                onClick={() => toggle(h.loan.id)}
                className={small}
              >
                {inPool ? 'Remove' : 'Add'}
              </button>
            );
          }}
        />
      </section>

      <section aria-labelledby="clo-fees">
        <h2 id="clo-fees" className="text-xl font-semibold">
          2. Set your fees
        </h2>
        <p className={`mt-1 ${note}`}>
          Each fee is a percent of the loan pool a year, paid every quarter. The
          senior fee is paid first, before any note interest. The subordinated
          fee is paid after the notes' interest and before the equity.
        </p>
        <div className="mt-4 flex flex-wrap items-start gap-6">
          <FeeSlider
            label="Senior fee"
            fee={save.seniorFee}
            range={FEES.senior}
            onChange={(seniorFee) => build((now) => ({ ...now, seniorFee }))}
          />
          <FeeSlider
            label="Subordinated fee"
            fee={save.subFee}
            range={FEES.sub}
            onChange={(subFee) => build((now) => ({ ...now, subFee }))}
          />
          <button
            type="button"
            disabled={atDefaults}
            onClick={() =>
              build((now) => ({
                ...now,
                seniorFee: FEES.senior.default,
                subFee: FEES.sub.default,
              }))
            }
            className={secondary}
          >
            Reset fees
          </button>
        </div>
        <p className={`mt-3 ${note}`}>
          You also earn an incentive fee that you cannot change:{' '}
          {percent(INCENTIVE.share, 0)} of the cash paid to the equity once the
          equity has earned {percent(INCENTIVE.hurdle, 0)} a year since launch.
        </p>
      </section>

      <section aria-labelledby="clo-launch">
        <h2 id="clo-launch" className="text-xl font-semibold">
          3. Launch the deal
        </h2>
        <p className={`mt-1 ${note}`}>
          The equity is {money(EQUITY, 0)}: you keep {money(MANAGER_STAKE, 0)}{' '}
          and outside buyers take the other {money(EQUITY - MANAGER_STAKE, 0)}.
          They buy only if a base case gives the equity at least{' '}
          {percent(LAUNCH_HURDLE, 0)} a year. In the base case every loan
          defaults at its rating's long-run average rate, with no recession and
          no trading.
        </p>
        <Figures
          items={[
            [
              'Projected equity return',
              projected === null
                ? 'Not yet'
                : `${cutPercent(projected)} a year`,
              projected === null
                ? 'Shown once the pool is complete'
                : 'The base case, after your fees',
            ],
          ]}
        />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!ready}
            aria-describedby="clo-launch-status"
            onClick={onLaunch}
            className={primary}
          >
            Launch
          </button>
          <p
            id="clo-launch-status"
            aria-live="polite"
            className={`max-w-measure text-pretty text-sm font-medium ${ready ? 'text-emerald-800' : 'text-ink'}`}
          >
            {problem ??
              (ready
                ? 'Equity buyers accept this deal. You can launch.'
                : `Equity buyers expect at least ${percent(LAUNCH_HURDLE, 0)} a year; this deal projects ${cutPercent(projected ?? 0)}.`)}
          </p>
        </div>
      </section>
    </>
  );
}

const EVENT_TITLES: [kind: LoanEvent['kind'], title: string][] = [
  ['default', 'Defaulted'],
  ['downgrade', 'Downgraded'],
  ['upgrade', 'Upgraded'],
  ['prepaid', 'Repaid early at par'],
  ['matured', 'Matured and repaid at par'],
  ['recovered', 'Recovery received on an earlier default'],
];

/** What the last trade on one side did, read out when it changes. */
function TradeNote({
  message,
  side,
}: {
  message: Message | null;
  side: Trade['side'];
}) {
  const shown = message?.side === side ? message : null;
  return (
    <div
      aria-live="polite"
      className="mt-3 min-h-10 max-w-measure text-pretty text-sm"
    >
      {shown && (
        <p
          className={shown.ok ? 'text-emerald-800' : 'font-medium text-red-700'}
        >
          {shown.text}
        </p>
      )}
    </div>
  );
}

function Run({
  save,
  run,
  message,
  heading,
  onTrade,
  onAdvance,
  onFinish,
}: {
  save: ManagerSave;
  run: DealRun;
  message: Message | null;
  heading: HeadingRef;
  onTrade: (side: Trade['side'], lot: Holding) => void;
  onAdvance: (quarters: number) => void;
  onFinish: () => void;
}) {
  const filter = useLoanFilter();
  const names = useMemo(
    () => new Map(universe(save.seed).map((loan) => [loan.id, loan.name])),
    [save.seed],
  );
  const nameOf = (id: string) => names.get(id) ?? id;
  const q = run.quarter;
  const record = run.quarters[q];
  const last = q >= REINVEST_QUARTERS;
  const pool = describe(run.holdings);
  const cash = money(down(run.cash));

  // Rows keep their place for the whole quarter, so a second quick click
  // never lands on another loan. Each table starts from the deal as it stood
  // before this quarter's trades. A loan sold stays in its row marked
  // "Sold", a loan bought stays on the menu marked "Bought", and a loan
  // that changes sides is added at the end of the other table.
  const opening = useMemo(
    () =>
      runDeal(
        {
          ...inputOf(save),
          trades: save.trades.filter((t) => t.quarter < save.quarter),
        },
        save.quarter,
      ),
    [save],
  );
  // A loan's rating and price depend on the quarter alone, so any list
  // that has the loan describes it.
  const lots = new Map(
    [...opening.holdings, ...opening.menu, ...run.holdings, ...run.menu].map(
      (h) => [h.loan.id, h],
    ),
  );
  /** `start`, then the loans this quarter's trades on `side` brought in. */
  const steady = (start: Holding[], side: Trade['side']) => {
    const rows = [...start];
    const listed = new Set(start.map((h) => h.loan.id));
    for (const t of save.trades) {
      if (t.quarter !== q || t.side !== side || listed.has(t.loanId)) continue;
      const lot = lots.get(t.loanId);
      // A defaulted loan cannot be bought back: it never joins the menu.
      if (!lot || (side === 'sell' && lot.status === 'D')) continue;
      listed.add(t.loanId);
      rows.push(lot);
    }
    return rows;
  };
  const heldRows = steady(opening.holdings, 'buy');
  const offers = filter.shown(steady(opening.menu, 'sell'));
  const held = new Set(run.holdings.map((h) => h.loan.id));
  const offered = new Set(run.menu.map((h) => h.loan.id));
  const muted = (active: boolean) => (active ? undefined : 'text-ink-muted');

  // Each kind of event with the loans it happened to; a loan whose rating
  // moved is shown with the rating it has now.
  const events = EVENT_TITLES.map(([kind, title]) => ({
    title,
    loans: record.events
      .filter((e) => e.kind === kind)
      .map((e) => {
        const now = lots.get(e.loanId)?.status;
        const moved = kind === 'upgrade' || kind === 'downgrade';
        return moved && now
          ? `${nameOf(e.loanId)} (now ${now})`
          : nameOf(e.loanId);
      }),
  })).filter((group) => group.loans.length > 0);
  const autoBought = run.quarters[q - 1].autoBought.map(nameOf);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="mr-auto" aria-live="polite">
          <h2 ref={heading} tabIndex={-1} className={stageHeading}>
            Quarter {q} of {REINVEST_QUARTERS}
          </h2>
          <p className="mt-1 max-w-measure text-pretty text-sm">
            The economy:{' '}
            {run.state === 'recession' ? (
              <>
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                  Recession
                </span>{' '}
                Defaults and downgrades are more likely, and loans sell for
                less.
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
          disabled={last}
          onClick={() => onAdvance(1)}
          className={primary}
        >
          Next quarter
        </button>
        <button
          type="button"
          disabled={last}
          onClick={() => onAdvance(4)}
          className={outline}
        >
          Next year
        </button>
      </div>

      {last && (
        <div className="space-y-3">
          <p className="max-w-measure text-pretty text-sm">
            This is the last quarter in which you can trade. After it, loans
            that repay retire the notes from AAA down, and at the end of year{' '}
            {QUARTERS / 4} the loans still held are sold at their prices.
          </p>
          <button type="button" onClick={onFinish} className={primary}>
            Run the rest of the deal
          </button>
        </div>
      )}

      <section aria-labelledby="clo-events">
        <h3 id="clo-events" className="text-lg font-semibold">
          What happened to your loans this quarter
        </h3>
        {events.length === 0 ? (
          <p className={`mt-2 ${note}`}>
            No rating changes, defaults or repayments.
          </p>
        ) : (
          <ul className="mt-2 max-w-measure text-pretty space-y-1 text-sm">
            {events.map((group) => (
              <li key={group.title}>
                <span className="font-medium">{group.title}:</span>{' '}
                {group.loans.join(', ')}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="clo-payments">
        <h3 id="clo-payments" className="text-lg font-semibold">
          Payments and tests
        </h3>
        <p className={`mb-4 mt-1 ${note}`}>
          In the tests a loan counts at par, cash in full and a defaulted loan
          at its expected recovery. CCC loans above {percent(CCC_LIMIT)} of the
          pool count at their market price instead of par.
        </p>
        <QuarterReport record={record} />
      </section>

      <section aria-labelledby="clo-holdings">
        <h3 id="clo-holdings" className="text-lg font-semibold">
          Your loans
        </h3>
        <Figures
          items={[
            ['Cash to reinvest', cash],
            [
              'Loans held',
              String(pool.live),
              pool.defaulted > 0
                ? `Plus ${pool.defaulted} defaulted, awaiting recovery`
                : `Par ${money(pool.live * LOT, 0)}`,
            ],
            [
              'CCC loans',
              `${percent(pool.cccShare)} of the pool`,
              `Above ${percent(CCC_LIMIT)}, the tests count the extra at market price`,
            ],
            ['Largest industry', pool.largest, pool.largestNote],
          ]}
        />
        <p className={`mt-3 ${note}`}>
          Selling a loan sells the whole {money(LOT, 0)} lot at its price. A
          loan you sell keeps its row, marked Sold, until the next quarter. A
          defaulted loan pays no interest; its recovery arrives two quarters
          after the default. Cash you leave idle is reinvested for you in a
          typical mix at the end of the quarter.
          {autoBought.length > 0 &&
            ` At the end of last quarter the deal bought: ${autoBought.join(', ')}.`}
        </p>
        <TradeNote message={message} side="sell" />
        <LoanTable
          caption="Loans the deal holds, and loans sold this quarter"
          rows={heldRows}
          empty="The deal holds no loans."
          rowClass={(h) => muted(held.has(h.loan.id))}
          actionHeading="Sell the lot"
          action={(h) => {
            const mine = held.has(h.loan.id);
            return (
              <button
                type="button"
                disabled={!mine}
                aria-label={
                  mine
                    ? `Sell ${h.loan.name}`
                    : `${h.loan.name}: sold this quarter`
                }
                onClick={() => onTrade('sell', h)}
                className={small}
              >
                {mine ? 'Sell' : 'Sold'}
              </button>
            );
          }}
        />
      </section>

      <section aria-labelledby="clo-menu">
        <h3 id="clo-menu" className="text-lg font-semibold">
          Loans you can buy
        </h3>
        <p className={`mt-1 ${note}`}>
          Each purchase is one {money(LOT, 0)} lot at the price shown, paid from
          your cash of {cash}. A loan you buy keeps its row here, marked Bought,
          until the next quarter. At most 7 of your loans may be in one
          industry. Every company is fictional.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-4">
          <Filters {...filter} />
        </div>
        <TradeNote message={message} side="buy" />
        <LoanTable
          caption="Loans offered this quarter, and loans bought this quarter"
          rows={offers}
          empty="No loan offered this quarter matches both filters."
          rowClass={(h) => muted(offered.has(h.loan.id))}
          actionHeading={`Buy one ${money(LOT, 0)} lot`}
          action={(h) => {
            const forSale = offered.has(h.loan.id);
            return (
              <button
                type="button"
                disabled={!forSale}
                aria-label={
                  forSale
                    ? `Buy one ${money(LOT, 0)} lot of ${h.loan.name}`
                    : `${h.loan.name}: bought this quarter`
                }
                onClick={() => onTrade('buy', h)}
                className={small}
              >
                {forSale ? 'Buy' : 'Bought'}
              </button>
            );
          }}
        />
      </section>
    </>
  );
}

function Results({
  save,
  run,
  result,
  heading,
}: {
  save: ManagerSave;
  run: DealRun;
  result: DealResult;
  heading: HeadingRef;
}) {
  // The same economy, starting pool and fees with no trades.
  const idle = useMemo(
    () => runDeal({ ...inputOf(save), trades: [] }, QUARTERS).result,
    [save],
  );
  if (!idle) return null;

  const trades = save.trades.length;
  const gap = result.managerScore - idle.managerScore;
  const verdict =
    trades === 0
      ? 'You made no trades, so your deal ended the same as doing nothing.'
      : money(Math.abs(gap)) === money(0)
        ? `Your ${trades} ${pluralize(trades, 'trade')} left your score where doing nothing would have.`
        : gap > 0
          ? `Your ${trades} ${pluralize(trades, 'trade')} added ${money(gap)} to your score.`
          : `Your ${trades} ${pluralize(trades, 'trade')} took ${money(-gap)} off your score.`;
  const recessions = run.quarters.filter((r) => r.state === 'recession').length;
  const rows: [label: string, text: (r: DealResult) => string, bold?: true][] =
    [
      ['Senior fee', (r) => money(r.fees.senior)],
      ['Subordinated fee', (r) => money(r.fees.sub)],
      ['Incentive fee', (r) => money(r.fees.incentive)],
      [
        `Gain or loss on your ${money(MANAGER_STAKE, 0)} of equity`,
        (r) => signedMoney(r.stakeGain),
      ],
      [
        'Score: your fees plus that gain or loss',
        (r) => money(r.managerScore),
        true,
      ],
      ["Equity investors' return a year", (r) => percent(r.equityIrr)],
      [
        'Quarters in which a test failed',
        (r) =>
          r.failedQuarters.length > 0 ? r.failedQuarters.join(', ') : 'None',
      ],
    ];
  const th = 'px-3 py-2 font-semibold';

  return (
    <section aria-labelledby="clo-results">
      <h2 id="clo-results" ref={heading} tabIndex={-1} className={stageHeading}>
        How the deal ended
      </h2>
      <p className="mt-2 max-w-measure text-pretty">
        Your score is{' '}
        <strong className="text-heading">{money(result.managerScore)}</strong>:
        your fees plus the gain or loss on the {money(MANAGER_STAKE, 0)} of
        equity you kept. The outside equity investors earned{' '}
        {percent(result.equityIrr)} a year.
      </p>
      <p className={`mt-2 ${note}`}>
        {verdict}{' '}
        {recessions === 0
          ? `The economy stayed normal for all ${QUARTERS} quarters.`
          : `The economy was in a recession in ${recessions} of the ${QUARTERS} quarters.`}
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse text-sm">
          <caption className="pb-2 text-left text-sm font-semibold text-heading">
            Your deal against doing nothing
          </caption>
          <thead>
            <tr className="border-b border-slate-300 bg-slate-50">
              <th scope="col" className={`${th} text-left`}>
                Result
              </th>
              <th scope="col" className={`${th} text-right`}>
                Your deal
              </th>
              <th scope="col" className={`${th} text-right`}>
                Doing nothing
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map(([label, text, bold]) => (
              <tr
                key={label}
                className={`border-b border-slate-200 ${bold ? 'font-semibold' : ''}`}
              >
                <th
                  scope="row"
                  className={`px-3 py-2 text-left ${bold ? 'font-semibold' : 'font-normal'}`}
                >
                  {label}
                </th>
                <td className="px-3 py-2 text-right">{text(result)}</td>
                <td className="px-3 py-2 text-right">{text(idle)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={`mt-3 ${note}`}>
        Doing nothing is the same economy, starting pool and fees with no
        trades: only the automatic reinvestment of idle cash. Fees and the gain
        or loss are totals over the deal's {QUARTERS / 4} years, each rounded,
        so they may not add up exactly.
      </p>
    </section>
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

export default function ManagerGame() {
  const [save, setSave] = useState<ManagerSave | null>(null);
  const [storageOk, setStorageOk] = useState(true);
  const [message, setMessage] = useState<Message | null>(null);
  // The game as of the last change, so that two clicks before the page
  // redraws both count.
  const latest = useRef<ManagerSave | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);

  function persist(next: ManagerSave) {
    latest.current = next;
    setSave(next);
    try {
      window.localStorage.setItem(MANAGER_KEY, JSON.stringify(next));
      setStorageOk(true);
    } catch {
      setStorageOk(false);
    }
  }

  useEffect(() => {
    let saved: ManagerSave | null = null;
    try {
      const text = window.localStorage.getItem(MANAGER_KEY);
      saved = text ? parseManagerSave(JSON.parse(text)) : null;
    } catch {
      // Storage that cannot be read, or text that is not JSON: a fresh game.
    }
    persist(saved ? settled(saved) : freshGame());
  }, []);

  const run = useMemo(
    () => (save?.launched ? runDeal(inputOf(save), save.quarter) : null),
    [save],
  );

  // When a click moves the game to a new stage, the old buttons are gone:
  // put focus, and so the view, on the new stage's heading. Never on load.
  const stage = !save?.launched ? 'build' : run?.done ? 'results' : 'run';
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    heading.current?.focus();
  }, [stage, save?.seed]);

  /** Change the game from its latest state; `next` returns null to refuse. */
  const change: Change = (next) => {
    const now = latest.current;
    const after = now && next(now);
    if (after) persist(after);
  };

  function launch() {
    change((now) => {
      if (now.launched || !launchTest(now).ready) return null;
      moveFocus.current = true;
      return { ...now, launched: true, quarter: 1 };
    });
  }

  function advance(quarters: number) {
    setMessage(null);
    change((now) =>
      now.launched && now.quarter < REINVEST_QUARTERS
        ? {
            ...now,
            quarter: Math.min(now.quarter + quarters, REINVEST_QUARTERS),
          }
        : null,
    );
  }

  function finish() {
    setMessage(null);
    change((now) => {
      if (!now.launched || now.quarter !== REINVEST_QUARTERS) return null;
      moveFocus.current = true;
      return { ...now, quarter: QUARTERS };
    });
  }

  function trade(side: Trade['side'], lot: Holding) {
    const now = latest.current;
    if (!now?.launched) return;
    const deal = now === save && run ? run : runDeal(inputOf(now), now.quarter);
    const order: Trade = { quarter: now.quarter, side, loanId: lot.loan.id };
    // A second click that arrives before the page redraws repeats the trade
    // just made: ignore it, so the first click's message stays.
    const made = now.trades[now.trades.length - 1];
    if (
      made?.quarter === order.quarter &&
      made.side === side &&
      made.loanId === order.loanId
    )
      return;
    const refusal =
      now.trades.length >= MAX_TRADES ? TRADE_LIMIT : tradeError(deal, order);
    if (refusal) {
      setMessage({ side, ok: false, text: refusal });
      return;
    }
    persist({ ...now, trades: [...now.trades, order] });
    const at = `at ${lot.price.toFixed(2)}`;
    setMessage({
      side,
      ok: true,
      text:
        side === 'sell'
          ? `Sold ${lot.loan.name} ${at}: ${money(down(worth(lot)))} of cash came in.`
          : `Bought one lot of ${lot.loan.name} ${at} for ${money(up(worth(lot)))}.`,
    });
  }

  function newGame() {
    moveFocus.current = true;
    setMessage(null);
    persist(freshGame());
  }

  if (!save)
    return <p className="text-sm text-ink-muted">Setting up your game…</p>;

  return (
    <div className="space-y-8">
      {!storageOk && (
        <p className="max-w-measure rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          This browser is not saving your game (storage is blocked or full). It
          will reset when you leave the page.
        </p>
      )}
      {!save.launched || !run ? (
        <Build
          save={save}
          heading={heading}
          change={change}
          onLaunch={launch}
        />
      ) : run.result ? (
        <Results save={save} run={run} result={run.result} heading={heading} />
      ) : (
        <Run
          save={save}
          run={run}
          message={message}
          heading={heading}
          onTrade={trade}
          onAdvance={advance}
          onFinish={finish}
        />
      )}
      <div className="border-t border-slate-200 pt-4">
        <NewGame key={save.seed} onConfirm={newGame} />
      </div>
    </div>
  );
}
