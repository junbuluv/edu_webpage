// The five ready-made CLOs of the investor game in the Finance Lab. A
// student compares them and buys the equity of one; the same economy then
// hits all five. Each is a whole deal: a starting pool, the two fees and,
// for three of them, a fixed trading rule. Everything comes from the game's
// seed. Pure and alias-free so `node --test` can run it.
import { FEES, LOT, POOL } from './deal.ts';
import { INDUSTRIES } from './economy.ts';
import type { Status } from './economy.ts';
import { priceOf, universe } from './loans.ts';
import { LAUNCH_HURDLE, fillTypical, projectEquityReturn } from './simulate.ts';
import type {
  DealInput,
  DealRun,
  Holding,
  ManagerRule,
  Trade,
} from './simulate.ts';

export interface ReadyMade {
  /** 'cautious', 'typical', 'bargain', 'fee-heavy' or 'quick-seller'. */
  id: string;
  /** The manager's name. Fictional. */
  manager: string;
  /** How the manager runs the deal, in one sentence. */
  style: string;
  /** The deal, ready for `runDeal` once the game's seed is added. */
  input: Omit<DealInput, 'seed'>;
}

// The limits that `poolError` and `tradeError` in simulate.ts check.
/** A pool starts as 50 lots of $10M. */
const POOL_LOTS = POOL / LOT;
/** At most seven lots in one industry: 15% of the pool. */
const INDUSTRY_LOTS = 7;
/** Amounts closer than this are the same amount. */
const ROUNDING = 1e-9;

/** The cautious deal's fees, each a share of the pool a year. */
const CAUTIOUS_FEES = { seniorFee: 0.001, subFee: 0.0025 };
/** The fee-heavy deal's senior fee. */
const HEAVY_SENIOR_FEE = 0.002;
/**
 * The fee-heavy deal's subordinated fee, counted in steps of 0.05% of the
 * pool a year: 0.65% where equity buyers accept it, and never less than
 * 0.40%, one step above the typical 0.35%.
 */
const HEAVY_SUB_STEPS = { most: 13, least: 8 };

/** What a lot costs to buy, or brings in when sold. */
const worth = (h: Holding) => (h.price * h.par) / 100;

/**
 * The loans of `offers`, the one paying the highest spread for its price
 * first; with `status`, only the loans of that status. Always a new list.
 */
function bestFirst(offers: Holding[], status?: Status): Holding[] {
  const perPrice = (h: Holding) => h.loan.spread / h.price;
  return offers
    .filter((h) => status === undefined || h.status === status)
    .sort((a, b) => perPrice(b) - perPrice(a));
}

/** How a manager chooses loans, at launch and each time it reinvests. */
interface Taste {
  /**
   * The loans on a menu that the manager would buy, the one it wants most
   * first. Returns a new list and leaves the menu as it is.
   */
  wants: (menu: Holding[]) => Holding[];
  /** It buys a CCC lot only while the deal holds fewer CCC lots than this. */
  mostCcc: number;
}

/** BB loans first, then B loans, and never a CCC loan. */
const CAUTIOUS: Taste = {
  wants: (menu) => [...bestFirst(menu, 'BB'), ...bestFirst(menu, 'B')],
  mostCcc: 0,
};
/**
 * Whatever pays the most for its price, with CCC loans up to seven lots.
 * The tests count CCC loans at par only up to 7.5% of the pool, which is
 * three lots, so four of seven count at their market price.
 */
const BARGAIN: Taste = { wants: (menu) => bestFirst(menu), mostCcc: 7 };

/**
 * The lots a manager with `taste` buys from `menu`, in the order it buys
 * them, when the deal holds `held` and has `cash`. It takes the loans it
 * wants one by one and passes over a CCC loan once the deal holds
 * `taste.mostCcc` CCC lots, a loan whose industry already has seven lots,
 * and a loan that costs more than the cash left. The last two are the
 * checks `tradeError` makes on a purchase, so the deal refuses none of
 * these lots when they are bought in this order.
 */
function picks(
  taste: Taste,
  menu: Holding[],
  held: Holding[],
  cash: number,
): Holding[] {
  // A defaulted loan counts in no industry, as in `tradeError`.
  const live = held.filter((h) => h.status !== 'D');
  const inIndustry = INDUSTRIES.map(() => 0);
  for (const h of live) inIndustry[h.loan.industry] += 1;
  let ccc = live.filter((h) => h.status === 'CCC').length;
  let left = cash;
  const bought: Holding[] = [];
  for (const offer of taste.wants(menu)) {
    if (offer.status === 'CCC' && ccc >= taste.mostCcc) continue;
    if (inIndustry[offer.loan.industry] >= INDUSTRY_LOTS) continue;
    if (worth(offer) > left + ROUNDING) continue;
    bought.push(offer);
    inIndustry[offer.loan.industry] += 1;
    if (offer.status === 'CCC') ccc += 1;
    left = Math.max(0, left - worth(offer));
  }
  return bought;
}

/**
 * The pool a manager with `taste` starts with: what it buys from the 90
 * launch loans with the $500M the deal raises. Launch prices are 99.25 to
 * 100, so the cash runs out at 50 lots.
 */
function startingPool(seed: number, taste: Taste): string[] {
  const menu: Holding[] = universe(seed)
    .filter((loan) => loan.issued === 0)
    .map((loan) => ({
      loan,
      status: loan.rating,
      price: priceOf(loan, loan.rating, 'normal', 0),
      par: LOT,
    }));
  return picks(taste, menu, [], POOL)
    .slice(0, POOL_LOTS)
    .map((h) => h.loan.id);
}

/**
 * The fee-heavy deal's subordinated fee on a pool: as much as equity
 * buyers accept, up to 0.65% of the pool a year. It starts at 0.65% and
 * comes down in steps of 0.05% until the launch test passes, never under
 * 0.40%. In about nine games in ten 0.65% passes.
 */
function heavySubFee(seed: number, loanIds: string[]): number {
  let steps = HEAVY_SUB_STEPS.most;
  // A whole number over 10,000 gives a clean decimal (0.0065).
  const fee = () => (steps * 5) / 10000;
  while (
    steps > HEAVY_SUB_STEPS.least &&
    projectEquityReturn(seed, loanIds, HEAVY_SENIOR_FEE, fee()) < LAUNCH_HURDLE
  )
    steps -= 1;
  return fee();
}

/** The loans a deal holds that were downgraded in the open quarter. */
function downgradedNow(run: DealRun): Holding[] {
  const downgraded = new Set(
    run.quarters[run.quarter].events
      .filter((event) => event.kind === 'downgrade')
      .map((event) => event.loanId),
  );
  return run.holdings.filter((h) => downgraded.has(h.loan.id));
}

/**
 * A ready-made manager's rule for one quarter of reinvestment. It sells
 * the loans `sells` names. A manager with a `taste` then spends the cash,
 * the sale money included, on the loans it wants. A manager without one
 * buys nothing, and the automatic reinvestment spends the cash the typical
 * way.
 *
 * What a manager with a taste leaves is too little for one more lot it
 * wants. The automatic reinvestment still gets that leftover, and buys
 * with it if a loan the manager passed over costs that little: for the
 * cautious manager, a CCC loan trading well below par.
 *
 * The rule reads the run it is given and never changes it; every list it
 * makes is new. It buys from the run's menu, so never a loan the deal
 * holds or has just sold.
 */
function ruleOf(
  sells: (run: DealRun) => Holding[],
  taste?: Taste,
): ManagerRule {
  return (run) => {
    const sold = sells(run);
    const kept = run.holdings.filter((h) => !sold.includes(h));
    // The cash as `runDeal` counts it once the sales are made.
    let cash = run.cash;
    for (const h of sold) cash += worth(h);
    const bought = taste ? picks(taste, run.menu, kept, cash) : [];
    const trade =
      (side: Trade['side']) =>
      (h: Holding): Trade => ({
        quarter: run.quarter,
        side,
        loanId: h.loan.id,
      });
    return [...sold.map(trade('sell')), ...bought.map(trade('buy'))];
  };
}

/** Sell a loan in the quarter it falls to CCC; reinvest the cautious way. */
const CAUTIOUS_RULE = ruleOf(
  (run) => downgradedNow(run).filter((h) => h.status === 'CCC'),
  CAUTIOUS,
);
/** Sell nothing; reinvest in whatever pays the most. */
const BARGAIN_RULE = ruleOf(() => [], BARGAIN);
/** Sell every loan in the quarter it is downgraded; buy nothing itself. */
const QUICK_SELLER_RULE = ruleOf(downgradedNow);

/**
 * The five ready-made deals of a game, always in this order:
 *
 * 1. `cautious`: every BB loan the industry limit allows, then the B loans
 *    paying the most for their price, and no CCC loan. Low fees. It sells a
 *    loan in the quarter it falls to CCC and reinvests the same way: BB
 *    loans first, then B loans.
 * 2. `typical`: the pool `fillTypical` builds, at the default fees.
 * 3. `bargain`: the loans paying the most for their price, with seven CCC
 *    lots, at the default fees. It reinvests the same way and sells
 *    nothing.
 * 4. `fee-heavy`: the typical pool, with a senior fee of 0.20% and a
 *    subordinated fee as high as equity buyers accept, up to 0.65% (see
 *    `heavySubFee`).
 * 5. `quick-seller`: the typical pool at the default fees. It sells any
 *    loan in the quarter it is downgraded.
 *
 * A deal without a rule makes no trades. In the three deals on the typical
 * pool `runDeal` reinvests the idle cash the typical way, which is their
 * style.
 */
export function readyMade(seed: number): ReadyMade[] {
  const typical = fillTypical(seed, []);
  const usual = { seniorFee: FEES.senior.default, subFee: FEES.sub.default };
  // The managers' names are invented and screened: a web search for each
  // first word on 2026-12-15 found no business of that name.
  return [
    {
      id: 'cautious',
      manager: 'Peatbarrow Loan Management',
      style:
        'Buys BB loans first, then B loans, charges low fees, and sells a loan in the quarter it falls to CCC.',
      input: {
        loanIds: startingPool(seed, CAUTIOUS),
        ...CAUTIOUS_FEES,
        trades: [],
        rule: CAUTIOUS_RULE,
      },
    },
    {
      id: 'typical',
      manager: 'Quillmoor Credit Partners',
      style:
        'Holds a typical pool, mostly B loans, charges typical fees, and makes no trades of its own.',
      input: { loanIds: [...typical], ...usual, trades: [] },
    },
    {
      id: 'bargain',
      manager: 'Kelpstone Capital',
      style:
        'Reaches for the highest-paying loans, with more CCC loans than the tests count at full value, and charges typical fees.',
      input: {
        loanIds: startingPool(seed, BARGAIN),
        ...usual,
        trades: [],
        rule: BARGAIN_RULE,
      },
    },
    {
      id: 'fee-heavy',
      manager: 'Thrushcombe Asset Management',
      style: 'Holds a typical pool and charges high fees.',
      input: {
        loanIds: [...typical],
        seniorFee: HEAVY_SENIOR_FEE,
        subFee: heavySubFee(seed, typical),
        trades: [],
      },
    },
    {
      id: 'quick-seller',
      manager: 'Sedgeholm Credit Advisors',
      style:
        'Holds a typical pool, charges typical fees, and sells any loan in the quarter it is downgraded.',
      input: {
        loanIds: [...typical],
        ...usual,
        trades: [],
        rule: QUICK_SELLER_RULE,
      },
    },
  ];
}
