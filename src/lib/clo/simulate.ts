// Running a whole deal in the CLO game in the Finance Lab: the launch, each
// quarter's events, payments and trades, the end of the deal, the checks on
// a pool and on a trade, and the launch test. A game is replayed from its
// seed and the player's decisions every time, so the same input always gives
// the same game. All money is in $ millions. Pure and alias-free so
// `node --test` can run it.
import {
  EQUITY,
  INDUSTRY_LIMIT,
  LAUNCH_SPREADS,
  NON_CALL,
  REFI_COST,
  RESET_COST,
  INDUSTRY_LOTS,
  LOT,
  MANAGER_STAKE,
  NOTES,
  POOL,
  POOL_LOTS,
  ROUNDING,
  SOFR,
  growHurdle,
  irr,
  marketSpreads,
  ocNumerator,
  payInterest,
  payPrincipal,
  splitToEquity,
} from './deal.ts';
import type { QuarterPayments, TestResult } from './deal.ts';
import {
  INDUSTRIES,
  LONGEST,
  QUARTERS,
  RECOVERY,
  REINVEST_QUARTERS,
  drawEconomy,
  normalDefault,
  noteMarket,
} from './economy.ts';
import type { EconomyPath, EconomyState, Rating, Status } from './economy.ts';
import { fateOf, priceOf, universe } from './loans.ts';
import type { Loan, LoanFate } from './loans.ts';

/**
 * One trade in `quarter`. A buy is one $10M lot at the loan's current
 * price; a sell is the whole position.
 */
export interface Trade {
  quarter: number;
  side: 'buy' | 'sell';
  loanId: string;
}

/**
 * A loan the deal holds, or one on the menu, as it stands in one quarter.
 * `price` is per 100 of par. `par` is always one $10M lot: what the deal
 * holds, or what a buy from the menu would add.
 */
export interface Holding {
  loan: Loan;
  status: Status;
  price: number;
  par: number;
}

/**
 * A ready-made manager's trading rule. It is called once in each quarter of
 * reinvestment, after that quarter's events and payments, with the deal as
 * it then stands (the quarter's record is the last of `run.quarters`). It
 * returns the trades to make that quarter, in order; the `quarter` they
 * name is not read.
 */
export type ManagerRule = (run: DealRun) => Trade[];

/**
 * A decision of the equity, made at the end of `quarter`, once that
 * quarter's cash has moved. A call sells every loan, repays the notes and
 * ends the deal. A refinancing reprices the classes the market would now
 * lend to for less. A reset reprices every class at today's market and
 * starts a new reinvestment period and a new life for the deal.
 */
export interface EquityAction {
  quarter: number;
  kind: 'call' | 'refinance' | 'reset';
}

export interface DealInput {
  seed: number;
  /** The starting pool, bought at launch. */
  loanIds: string[];
  /** The two fees, each a share of the pool a year. */
  seniorFee: number;
  subFee: number;
  /** The player's trades. Not used when `rule` is given. */
  trades: Trade[];
  rule?: ManagerRule;
  /** The equity's decisions, at most one a quarter. */
  actions?: EquityAction[];
}

/**
 * Something that happened to a loan the deal held. A loan that is prepaid,
 * matured or recovered leaves the deal that quarter; a defaulted loan stays,
 * paying nothing, until its recovery arrives two quarters later.
 */
export interface LoanEvent {
  loanId: string;
  kind:
    | 'upgrade'
    | 'downgrade'
    | 'default'
    | 'prepaid'
    | 'matured'
    | 'recovered';
}

/** One quarter of the deal. Quarter 0 is the launch: nothing is paid. */
export interface QuarterRecord {
  quarter: number;
  state: EconomyState;
  events: LoanEvent[];
  /** Where the quarter's interest went. */
  payments: QuarterPayments;
  /**
   * Where the principal went. Zero while the deal reinvests, unless it is
   * called that quarter.
   */
  principal: { toNotes: number; toEquity: number; incentiveFee: number };
  /** The tests as measured this quarter. Empty at launch. */
  tests: TestResult[];
  /** What each class of notes is owed at the end of the quarter. */
  balances: number[];
  /** Par of the loans held at the end of the quarter, defaults left out. */
  poolPar: number;
  /** Cash held at the end of the quarter. */
  cash: number;
  /** The loans the deal bought by itself with the quarter's idle cash. */
  autoBought: string[];
  /** What each class paid over SOFR this quarter. */
  spreads: number[];
  /**
   * What the market would ask of each class this quarter: the spreads a
   * refinancing or a reset would pay.
   */
  market: number[];
  /** The equity's decision carried out at the end of the quarter, if any. */
  action: EquityAction['kind'] | null;
}

/** What the equity could decide at the end of a quarter, and what it would bring. */
export interface EquityOptions {
  call: {
    /** Why the deal cannot be called now, as a sentence; null when it can. */
    refusal: string | null;
    /** What the loans would sell for, plus the cash. */
    proceeds: number;
    /** What the notes are owed. */
    owed: number;
    /** What the equity would receive, after the incentive fee. */
    toEquity: number;
    incentiveFee: number;
  };
  refinance: {
    refusal: string | null;
    /** The classes that would be repriced, as indexes into NOTES. */
    classes: number[];
    /** Each class's spread after the refinancing. */
    spreads: number[];
    /** Interest a year the notes would save at today's balances. */
    saving: number;
    /** What it costs, paid from next quarter's interest. */
    cost: number;
  };
  reset: {
    refusal: string | null;
    /** Each class's spread after the reset: today's market. */
    spreads: number[];
    /** Interest a year saved at today's balances; negative when it costs. */
    saving: number;
    cost: number;
    /** The new last quarter of reinvestment. */
    reinvestEnd: number;
    /** The quarter the deal would then end. */
    end: number;
  };
}

export interface DealResult {
  /** The equity's return a year; -1 when it was never paid anything. */
  equityIrr: number;
  /** Cash paid to all the equity in each quarter. */
  equityCash: number[];
  /** What the manager was paid, by kind of fee. */
  fees: { senior: number; sub: number; incentive: number };
  /** What the manager's $25M of equity was paid, less the $25M. */
  stakeGain: number;
  /** All the fees plus `stakeGain`. */
  managerScore: number;
  /** The quarters in which a test failed. */
  failedQuarters: number[];
}

/**
 * A deal run up to `quarter`. During reinvestment that quarter is still
 * open: `holdings`, `menu` and `cash` are what the manager can trade with,
 * after the trades made so far and before the deal reinvests the idle cash.
 * The quarter's record already shows how it closes if nothing more is done.
 */
export interface DealRun {
  quarter: number;
  state: EconomyState;
  /** One record a quarter, from the launch to `quarter`. */
  quarters: QuarterRecord[];
  holdings: Holding[];
  /** Every loan that can be bought this quarter, at this quarter's price. */
  menu: Holding[];
  cash: number;
  /** What each class pays over SOFR from the next quarter on. */
  spreads: number[];
  /** The last quarter of reinvestment: 16, or 16 quarters after a reset. */
  reinvestEnd: number;
  /**
   * The quarter the deal ends: 32, 32 quarters after a reset, or the
   * quarter it was called.
   */
  end: number;
  /** True once the deal has ended. */
  done: boolean;
  result: DealResult | null;
  /**
   * What the equity could decide at the end of `quarter`. Null once the
   * deal has ended, and in the views a manager's rule is shown.
   */
  options: EquityOptions | null;
}

/**
 * The quarter a deal ends when every one of `actions` was carried out: the
 * quarter of a call, 32 quarters after a reset, or else 32.
 */
export function endOf(actions: readonly EquityAction[]): number {
  const call = actions.find((a) => a.kind === 'call');
  if (call) return call.quarter;
  const reset = actions.find((a) => a.kind === 'reset');
  return reset ? reset.quarter + QUARTERS : QUARTERS;
}

/** Equity buyers must expect at least this return a year for a launch. */
export const LAUNCH_HURDLE = 0.12;

/** The lots of each rating that a typical pool aims at. */
const TYPICAL: Record<Rating, number> = { BB: 10, B: 37, CCC: 3 };
/** The industry limit as the messages write it: "15%". */
const INDUSTRY_SHARE = `${Math.round(INDUSTRY_LIMIT * 100)}%`;
/** The order in which ratings are tried when two are equally short. */
const TIE_ORDER: readonly Rating[] = ['B', 'BB', 'CCC'];
/** Quarters between a default and the cash recovered from it. */
const RECOVERY_LAG = 2;
/** A higher number is a worse status. */
const RANK: Record<Status, number> = { BB: 0, B: 1, CCC: 2, D: 3 };

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
/** What a lot costs to buy, or brings in when sold. */
export const worth = (h: Holding) => (h.price * h.par) / 100;
const parOf = (h: Holding) => h.par;
/** Whether a loan has not defaulted. */
const live = (h: Holding) => h.status !== 'D';
/** The spread a loan pays for each dollar it costs. */
const spreadPerPrice = (h: Holding) => h.loan.spread / h.price;
// Amounts in a refusal, to `digits` decimals: a cost is rounded up and the
// cash at hand down, so a lot that costs a little more than the cash never
// reads as the same amount. A trade refusal uses two decimals, as the
// trading panel does, and the panel shows the cash rounded down too.
const roundedUp = (x: number, digits: number) => {
  const scale = 10 ** digits;
  return (Math.ceil(x * scale - 1e-6) / scale).toFixed(digits);
};
export const roundedDown = (x: number, digits: number) => {
  const scale = 10 ** digits;
  return (Math.floor(Math.max(0, x) * scale + 1e-6) / scale).toFixed(digits);
};

/**
 * Everything a seed decides: the economy, the loans and their fates, and
 * the market for CLO notes, each as far as the longest deal runs.
 */
interface World {
  economy: EconomyPath;
  loans: Loan[];
  fates: Map<string, LoanFate>;
  /** The note market as a multiple of the launch spreads, by quarter. */
  market: number[];
}

function worldOf(seed: number): World {
  const economy = drawEconomy(seed, LONGEST);
  const loans = universe(seed);
  const fates = new Map(
    loans.map((loan) => [loan.id, fateOf(seed, loan, economy)]),
  );
  return { economy, loans, fates, market: noteMarket(seed, economy.states) };
}

/** A loan as it stands in quarter `q`. */
function holdingOf(world: World, loan: Loan, q: number): Holding {
  const fate = world.fates.get(loan.id)!;
  if (fate.defaulted !== null && fate.defaulted <= q) {
    // A defaulted loan is worth what it will recover, which the economy set
    // in the quarter it defaulted.
    const state = world.economy.states[fate.defaulted];
    return { loan, status: 'D', price: priceOf(loan, 'D', state, q), par: LOT };
  }
  const status = fate.status[q];
  const price = priceOf(loan, status, world.economy.states[q], q);
  return { loan, status, price, par: LOT };
}

/** Whether a loan nobody holds can be bought in quarter `q`. */
function offered(world: World, loan: Loan, q: number): boolean {
  const fate = world.fates.get(loan.id)!;
  return (
    loan.issued <= q &&
    loan.maturity > q &&
    (fate.defaulted === null || fate.defaulted > q) &&
    (fate.prepaid === null || fate.prepaid > q)
  );
}

/** The 90 loans on the menu at launch. */
export function launchMenu(seed: number): Holding[] {
  return universe(seed)
    .filter((loan) => loan.issued === 0)
    .map((loan) => ({
      loan,
      status: loan.rating,
      price: priceOf(loan, loan.rating, 'normal', 0),
      par: LOT,
    }));
}

/** The launch loans that `loanIds` names, each once, in the order named. */
function pickedFrom(menu: Holding[], loanIds: string[]): Holding[] {
  const picked: Holding[] = [];
  for (const id of loanIds) {
    const offer = menu.find((h) => h.loan.id === id);
    if (offer && !picked.includes(offer)) picked.push(offer);
  }
  return picked;
}

/** How many loans that have not defaulted are in each industry. */
export function industryLots(held: Holding[]): number[] {
  const lots = INDUSTRIES.map(() => 0);
  for (const h of held) if (live(h)) lots[h.loan.industry] += 1;
  return lots;
}

/**
 * The next loan a typical pool would buy from `offers`: of the rating the
 * pool is furthest short of (aiming at 10 BB, 37 B and 3 CCC lots), the
 * loan paying the highest spread for its price. It never puts more than
 * seven lots in one industry, never spends more than `cash`, and never
 * takes CCC loans past three lots. Returns null when no loan qualifies.
 */
function typicalPick(
  held: Holding[],
  offers: Holding[],
  cash: number,
): Holding | null {
  const lots: Record<Rating, number> = { BB: 0, B: 0, CCC: 0 };
  for (const h of held) if (h.status !== 'D') lots[h.status] += 1;
  const inIndustry = industryLots(held);
  const short = (rating: Rating) => TYPICAL[rating] - lots[rating];
  for (const rating of [...TIE_ORDER].sort((a, b) => short(b) - short(a))) {
    if (rating === 'CCC' && short('CCC') <= 0) continue;
    let best: Holding | null = null;
    for (const offer of offers) {
      if (offer.status !== rating) continue;
      if (inIndustry[offer.loan.industry] >= INDUSTRY_LOTS) continue;
      if (worth(offer) > cash + ROUNDING) continue;
      if (best === null || spreadPerPrice(offer) > spreadPerPrice(best))
        best = offer;
    }
    if (best) return best;
  }
  return null;
}

/**
 * Fill a pool the typical way: keep the launch loans in `loanIds` and add
 * loans until there are 50, aiming at 10 BB, 37 B and 3 CCC, the highest
 * spread for the price first, with at most seven loans in an industry and
 * a cost within the $500M the deal raises. Returns the whole pool's ids.
 */
export function fillTypical(seed: number, loanIds: string[]): string[] {
  const menu = launchMenu(seed);
  const picked = pickedFrom(menu, loanIds);
  let cash = POOL - sum(picked.map(worth));
  while (picked.length < POOL_LOTS) {
    const rest = menu.filter((h) => !picked.includes(h));
    const pick = typicalPick(picked, rest, cash);
    if (!pick) break;
    picked.push(pick);
    cash -= worth(pick);
  }
  return picked.map((h) => h.loan.id);
}

/**
 * Why a pool cannot launch, as a sentence for the player, or null when it
 * can. Only launch loans count, each once. The first problem found is the
 * one named: too few loans, then a crowded industry, then the cost.
 */
export function poolError(seed: number, loanIds: string[]): string | null {
  const picked = pickedFrom(launchMenu(seed), loanIds);
  const missing = POOL_LOTS - picked.length;
  if (missing === 1) return `Pick 1 more loan: a pool holds ${POOL_LOTS}.`;
  if (missing > 0)
    return `Pick ${missing} more loans: a pool holds ${POOL_LOTS}.`;
  const crowded = industryLots(picked).findIndex((n) => n > INDUSTRY_LOTS);
  if (crowded >= 0)
    return `Too many loans in ${INDUSTRIES[crowded]}: at most ${INDUSTRY_LOTS} (${INDUSTRY_SHARE} of the pool).`;
  const cost = sum(picked.map(worth));
  if (cost > POOL + ROUNDING)
    return `The pool costs $${roundedUp(cost, 1)} million; the deal raises $${POOL} million.`;
  // No lot costs under $9.9M at launch, so more than 50 always cost too
  // much. This catches them if launch prices ever fall.
  if (missing < 0)
    return `Remove ${-missing} ${missing === -1 ? 'loan' : 'loans'}: a pool holds ${POOL_LOTS}.`;
  return null;
}

/**
 * Why a trade is refused, as a sentence for the player, or null when it is
 * allowed. `run` is the deal in the quarter of the trade.
 */
export function tradeError(run: DealRun, trade: Trade): string | null {
  if (run.quarter > run.reinvestEnd || trade.quarter > run.reinvestEnd)
    return `Trading stops after quarter ${run.reinvestEnd}, when the reinvestment period ends.`;
  const held = run.holdings.some((h) => h.loan.id === trade.loanId);
  if (trade.side === 'sell') return held ? null : 'You do not hold that loan.';
  if (held) return 'You already hold that loan.';
  const offer = run.menu.find((h) => h.loan.id === trade.loanId);
  if (!offer) return 'That loan is not offered this quarter.';
  if (worth(offer) > run.cash + ROUNDING)
    return `Not enough cash: this lot costs $${roundedUp(worth(offer), 2)} million and you have $${roundedDown(run.cash, 2)} million.`;
  if (industryLots(run.holdings)[offer.loan.industry] >= INDUSTRY_LOTS)
    return `That would put more than ${INDUSTRY_SHARE} of the pool in one industry.`;
  return null;
}

/**
 * What quarter `q` brings to the loans a deal holds: each loan's event, the
 * interest the pool pays, the par it is paid on, and the cash that comes in
 * from repayments and recoveries. A loan that repays this quarter, early or
 * at maturity, still pays the quarter's interest. A loan that defaults pays
 * none from that quarter on, and its recovery arrives two quarters later.
 */
function meetFates(world: World, loans: Loan[], q: number) {
  const events: LoanEvent[] = [];
  let interest = 0;
  let payingPar = 0;
  let cashIn = 0;
  for (const loan of loans) {
    const fate = world.fates.get(loan.id)!;
    if (fate.defaulted !== null && fate.defaulted <= q) {
      if (fate.defaulted === q)
        events.push({ loanId: loan.id, kind: 'default' });
      else if (q >= fate.defaulted + RECOVERY_LAG) {
        cashIn += worth(holdingOf(world, loan, q));
        events.push({ loanId: loan.id, kind: 'recovered' });
      }
      continue;
    }
    interest += (LOT * (SOFR + loan.spread)) / 4;
    payingPar += LOT;
    const before = fate.status[q - 1];
    const now = fate.status[q];
    if (fate.prepaid === q || loan.maturity === q) {
      cashIn += LOT;
      const kind = fate.prepaid === q ? 'prepaid' : 'matured';
      events.push({ loanId: loan.id, kind });
    } else if (now !== before) {
      const kind = RANK[now] > RANK[before] ? 'downgrade' : 'upgrade';
      events.push({ loanId: loan.id, kind });
    }
  }
  return { events, interest, payingPar, cashIn };
}

/** The scores of a deal that has run to the end. */
function resultOf(quarters: QuarterRecord[]): DealResult {
  const equityCash = quarters.map(
    (r) => r.payments.toEquity + r.principal.toEquity,
  );
  const fees = {
    senior: sum(quarters.map((r) => r.payments.seniorFee)),
    sub: sum(quarters.map((r) => r.payments.subFee)),
    incentive: sum(
      quarters.map((r) => r.payments.incentiveFee + r.principal.incentiveFee),
    ),
  };
  const stakeGain = (MANAGER_STAKE / EQUITY) * sum(equityCash) - MANAGER_STAKE;
  return {
    equityIrr: irr([-EQUITY, ...equityCash.slice(1)]),
    equityCash,
    fees,
    stakeGain,
    managerScore: fees.senior + fees.sub + fees.incentive + stakeGain,
    failedQuarters: quarters
      .filter((r) => r.tests.some((t) => !t.pass))
      .map((r) => r.quarter),
  };
}

/**
 * Run a deal from its launch to quarter `upTo` (0 to LONGEST; anything else
 * is brought into that range). The run stops in the quarter the deal ends.
 *
 * Quarter 0 buys the starting pool at menu prices, and the money left over
 * is cash. Then each quarter, in this order:
 *
 * 1. The equity's 12% hurdle grows by a quarter.
 * 2. Each loan held meets its fate: its rating moves, it defaults, or it
 *    repays at par, early or at maturity. Cash arrives from loans that
 *    defaulted two quarters back.
 * 3. Interest from every loan that has not defaulted is paid out in the
 *    deal's order, with any cost of a refinancing or a reset still owed.
 *    The fees are charged on the par that paid interest.
 * 4. During reinvestment (quarters 1 to 16, or the 16 quarters after a
 *    reset) the manager trades: the rule's trades if there is a rule,
 *    otherwise the listed trades for the quarter. A trade the rules refuse
 *    is skipped. Then the deal spends the idle cash the way `fillTypical`
 *    would, never buying back a loan sold that quarter.
 * 5. After reinvestment all cash repays the notes from AAA down, then goes
 *    to the equity. In the deal's last quarter (32, or 32 quarters after a
 *    reset) every loan left is sold at its price first.
 * 6. The equity's decision for the quarter in `input.actions`, if any, is
 *    carried out when `options` allows it, and skipped when it does not.
 */
export function runDeal(input: DealInput, upTo: number): DealRun {
  const wanted = Math.floor(upTo);
  const target = wanted >= 0 ? Math.min(wanted, LONGEST) : 0;
  const world = worldOf(input.seed);
  const { states } = world.economy;
  /** The loans the deal holds, in the order it bought them. */
  const held = new Map<string, Loan>();
  let cash = POOL;
  let balances = NOTES.map((note) => note.size);
  let hurdle = EQUITY;
  /** What each class pays over SOFR, in NOTES order. */
  let spreads = [...LAUNCH_SPREADS];
  /** Costs of a refinancing or a reset not yet paid. */
  let expenses = 0;
  let reinvestEnd = REINVEST_QUARTERS;
  let end = QUARTERS;
  /** The last quarter of the non-call period. */
  let nonCallEnd = NON_CALL;
  let wasReset = false;
  const quarters: QuarterRecord[] = [];

  const marketIn = (q: number) => marketSpreads(world.market[q]);
  const holdingsIn = (q: number) =>
    [...held.values()].map((loan) => holdingOf(world, loan, q));
  /** The deal as the manager sees it in quarter `q`. */
  const view = (q: number, records: QuarterRecord[]): DealRun => ({
    quarter: q,
    state: states[q],
    quarters: records,
    holdings: holdingsIn(q),
    menu: world.loans
      .filter((loan) => !held.has(loan.id) && offered(world, loan, q))
      .map((loan) => holdingOf(world, loan, q)),
    cash,
    spreads,
    reinvestEnd,
    end,
    done: false,
    result: null,
    options: null,
  });
  const buy = (lot: Holding) => {
    cash = Math.max(0, cash - worth(lot));
    held.set(lot.loan.id, lot.loan);
  };
  /** Carry out a trade if the rules allow it; says whether they did. */
  const trade = (q: number, side: Trade['side'], loanId: string): boolean => {
    const now = view(q, quarters);
    if (tradeError(now, { quarter: q, side, loanId }) !== null) return false;
    if (side === 'sell') {
      cash += worth(now.holdings.find((h) => h.loan.id === loanId)!);
      held.delete(loanId);
    } else buy(now.menu.find((h) => h.loan.id === loanId)!);
    return true;
  };
  /** Par of the loans held in quarter `q` that have not defaulted. */
  const poolPar = (q: number) => sum(holdingsIn(q).filter(live).map(parOf));

  /**
   * What the equity could decide at the end of quarter `q`, once the
   * quarter's cash has moved, with `tests` as measured that quarter.
   */
  const optionsAt = (
    q: number,
    tests: TestResult[],
    decided = false,
  ): EquityOptions => {
    const market = marketIn(q);
    const owed = sum(balances);
    const proceeds = cash + sum(holdingsIn(q).map(worth));
    const left = splitToEquity(Math.max(0, proceeds - owed), hurdle);
    const cheaper = NOTES.map((_, i) => i).filter(
      (i) => balances[i] > ROUNDING && market[i] < spreads[i] - ROUNDING,
    );
    const refinanced = spreads.map((s, i) =>
      cheaper.includes(i) ? market[i] : s,
    );
    /** Interest a year the notes would save at `next` spreads. */
    const saving = (next: number[]) =>
      sum(balances.map((b, i) => b * (spreads[i] - next[i])));
    const blocked =
      q >= end
        ? 'The deal ends this quarter.'
        : decided
          ? "This quarter's decision is made: the next can come next quarter."
          : q <= nonCallEnd
            ? `Not before quarter ${nonCallEnd + 1}: the ${NON_CALL} quarters after ${wasReset ? 'the reset' : 'launch'} are the non-call period.`
            : null;
    const failed = tests.some((t) => !t.pass);
    const repaid = owed <= ROUNDING;
    return {
      call: {
        refusal:
          blocked ??
          (proceeds < owed - ROUNDING
            ? `The loans and the cash would bring in $${roundedDown(proceeds, 1)} million, less than the $${roundedUp(owed, 1)} million the notes are owed: a call must repay them in full.`
            : null),
        proceeds,
        owed,
        toEquity: left.toEquity,
        incentiveFee: left.incentiveFee,
      },
      refinance: {
        refusal:
          blocked ??
          (repaid
            ? 'Every note is repaid.'
            : failed
              ? 'A coverage test failed this quarter: notes are refinanced only while every test passes.'
              : cheaper.length === 0
                ? "No class of notes would pay a lower spread at today's market."
                : null),
        classes: cheaper,
        spreads: refinanced,
        saving: saving(refinanced),
        cost: REFI_COST * sum(cheaper.map((i) => balances[i])),
      },
      reset: {
        refusal:
          blocked ??
          (wasReset
            ? 'The deal has already been reset once.'
            : repaid
              ? 'Every note is repaid, so there is nothing to reset.'
              : failed
                ? 'A coverage test failed this quarter: a deal is reset only while every test passes.'
                : null),
        spreads: market,
        saving: saving(market),
        cost: RESET_COST * owed,
        reinvestEnd: q + REINVEST_QUARTERS,
        end: q + QUARTERS,
      },
    };
  };

  for (const loanId of input.loanIds) trade(0, 'buy', loanId);
  quarters.push({
    quarter: 0,
    state: states[0],
    events: [],
    payments: {
      interest: 0,
      seniorFee: 0,
      expenses: 0,
      noteInterest: NOTES.map(() => 0),
      deferred: NOTES.map(() => 0),
      diverted: 0,
      subFee: 0,
      incentiveFee: 0,
      toEquity: 0,
    },
    principal: { toNotes: 0, toEquity: 0, incentiveFee: 0 },
    tests: [],
    balances,
    poolPar: poolPar(0),
    cash,
    autoBought: [],
    spreads,
    market: marketIn(0),
    action: null,
  });

  /** The last quarter while it is open for trades; see DealRun. */
  let open: DealRun | null = null;
  /** The tests of the last quarter run. */
  let lastTests: TestResult[] = [];
  for (let q = 1; q <= Math.min(target, end); q++) {
    hurdle = growHurdle(hurdle);

    // What happened to each loan, and the cash that came in.
    const fates = meetFates(world, [...held.values()], q);
    cash += fates.cashIn;
    for (const { loanId, kind } of fates.events)
      if (kind === 'prepaid' || kind === 'matured' || kind === 'recovered')
        held.delete(loanId);

    // The interest goes out in the deal's order, with the tests measured
    // on the pool as it now stands.
    const holdings = holdingsIn(q);
    const paid = payInterest({
      interest: fates.interest,
      feeBase: fates.payingPar,
      balances,
      numerator: ocNumerator({
        performingPar: poolPar(q),
        ccc: holdings.filter((h) => h.status === 'CCC'),
        defaultedRecovery: sum(holdings.filter((h) => !live(h)).map(worth)),
        principalCash: cash,
      }),
      seniorFee: input.seniorFee,
      subFee: input.subFee,
      hurdle,
      spreads,
      expenses,
    });
    balances = paid.balances;
    hurdle = paid.hurdle;
    // shortcut: a cost still unpaid when the deal ends is dropped. It cannot
    // happen today: a decision needs every test passing, and a quarter's
    // interest (about 1.9% of the pool) is far above the largest cost (0.5%
    // of the notes). Take it from the sale proceeds if costs ever grow.
    expenses -= paid.payments.expenses;
    lastTests = paid.tests;
    /** The spreads the notes were paid this quarter. */
    const paidSpreads = spreads;

    /** The quarter's record as the deal now stands. */
    const record = (
      principal: QuarterRecord['principal'],
      autoBought: string[],
      action: QuarterRecord['action'],
    ): QuarterRecord => ({
      quarter: q,
      state: states[q],
      events: fates.events,
      payments: paid.payments,
      principal,
      tests: paid.tests,
      balances,
      poolPar: poolPar(q),
      cash,
      autoBought,
      spreads: paidSpreads,
      market: marketIn(q),
      action,
    });
    let principal = { toNotes: 0, toEquity: 0, incentiveFee: 0 };
    const autoBought: string[] = [];

    if (q <= reinvestEnd) {
      const trades = input.rule
        ? input.rule(view(q, [...quarters, record(principal, [], null)]))
        : input.trades.filter((t) => t.quarter === q);
      const sold = new Set<string>();
      for (const t of trades)
        if (trade(q, t.side, t.loanId) && t.side === 'sell') sold.add(t.loanId);
      if (q === target) open = view(q, quarters);
      // The idle cash buys what a typical pool would.
      for (;;) {
        const now = view(q, quarters);
        const offers = now.menu.filter((h) => !sold.has(h.loan.id));
        const pick = typicalPick(now.holdings, offers, cash);
        if (!pick) break;
        buy(pick);
        autoBought.push(pick.loan.id);
      }
    } else {
      if (q === end) {
        cash += sum(holdingsIn(q).map(worth));
        held.clear();
      }
      const owed = sum(balances);
      const out = payPrincipal(cash, balances, hurdle);
      balances = out.balances;
      hurdle = out.hurdle;
      cash = 0;
      principal = {
        toNotes: owed - sum(balances),
        toEquity: out.toEquity,
        incentiveFee: out.incentiveFee,
      };
    }

    // The equity's decision, made once the quarter's cash has moved.
    const choice = input.actions?.find((a) => a.quarter === q);
    const options = choice ? optionsAt(q, paid.tests) : null;
    let action: QuarterRecord['action'] = null;
    if (choice && options && options[choice.kind].refusal === null) {
      action = choice.kind;
      if (choice.kind === 'call') {
        // Every loan is sold and the notes are repaid in full.
        cash += sum(holdingsIn(q).map(worth));
        held.clear();
        const owed = sum(balances);
        const out = payPrincipal(cash, balances, hurdle);
        balances = out.balances;
        hurdle = out.hurdle;
        cash = 0;
        principal = {
          toNotes: principal.toNotes + owed - sum(balances),
          toEquity: principal.toEquity + out.toEquity,
          incentiveFee: principal.incentiveFee + out.incentiveFee,
        };
        end = q;
        open = null;
      } else if (choice.kind === 'refinance') {
        expenses += options.refinance.cost;
        spreads = options.refinance.spreads;
      } else {
        expenses += options.reset.cost;
        spreads = options.reset.spreads;
        reinvestEnd = options.reset.reinvestEnd;
        end = options.reset.end;
        nonCallEnd = q + NON_CALL;
        wasReset = true;
      }
    }
    quarters.push(record(principal, autoBought, action));
  }

  const last = quarters.length - 1;
  const done = last === end;
  return {
    ...(open ?? view(last, quarters)),
    quarters,
    spreads,
    reinvestEnd,
    end,
    done,
    result: done ? resultOf(quarters) : null,
    options: done
      ? null
      : optionsAt(last, lastTests, quarters[last].action !== null),
  };
}

/**
 * The return a year that equity buyers expect from a pool and fees: the
 * launch test's base case. Buyers assume normal times last: there is no
 * recession, no rating change and no trade. Each quarter each loan loses
 * its rating's chance of default in a normal quarter, and 65% of the lost
 * par comes back at once. Recessions do come, so most games pay the equity
 * less than this. In quarters 1 to 16 that cash buys more of
 * the same pool at par, so it earns the pool's average spread. From quarter
 * 17 the pool repays in 16 equal parts, the last of them a sale at par in
 * quarter 32. Fees, tests and the incentive fee work as in the game.
 */
export function projectEquityReturn(
  seed: number,
  loanIds: string[],
  seniorFee: number,
  subFee: number,
): number {
  const picked = pickedFrom(launchMenu(seed), loanIds);
  let pars = picked.map((h) => h.par);
  let cash = Math.max(0, POOL - sum(picked.map(worth)));
  let balances = NOTES.map((note) => note.size);
  let hurdle = EQUITY;
  const flows = [-EQUITY];
  for (let q = 1; q <= QUARTERS; q++) {
    hurdle = growHurdle(hurdle);

    let interest = 0;
    picked.forEach(({ loan }, i) => {
      const lost = pars[i] * normalDefault(loan.rating);
      pars[i] -= lost;
      cash += lost * RECOVERY.normal;
      interest += (pars[i] * (SOFR + loan.spread)) / 4;
    });
    const par = sum(pars);
    const paid = payInterest({
      interest,
      feeBase: par,
      balances,
      numerator: ocNumerator({
        performingPar: par,
        ccc: picked.flatMap((h, i) =>
          h.loan.rating === 'CCC' ? [{ par: pars[i], price: h.price }] : [],
        ),
        defaultedRecovery: 0,
        principalCash: cash,
      }),
      seniorFee,
      subFee,
      hurdle,
    });
    balances = paid.balances;
    hurdle = paid.hurdle;
    let toEquity = paid.payments.toEquity;

    if (q <= REINVEST_QUARTERS) {
      if (par > 0) {
        const grown = 1 + cash / par;
        pars = pars.map((p) => p * grown);
        cash = 0;
      }
    } else {
      const part = 1 / (QUARTERS - q + 1);
      cash += sum(pars) * part;
      pars = pars.map((p) => p * (1 - part));
      const out = payPrincipal(cash, balances, hurdle);
      balances = out.balances;
      hurdle = out.hurdle;
      toEquity += out.toEquity;
      cash = 0;
    }
    flows.push(toEquity);
  }
  return irr(flows);
}
