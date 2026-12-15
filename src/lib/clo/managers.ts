// The five ready-made CLOs of the investor game in the Finance Lab. A
// student compares them and buys the equity of one; the same economy then
// hits all five. Each is a whole deal: a starting pool, the two fees and,
// for two of them, a fixed trading rule. Everything comes from the game's
// seed. Pure and alias-free so `node --test` can run it.
import { FEES, LOT, POOL } from './deal.ts';
import { INDUSTRIES } from './economy.ts';
import type { Rating } from './economy.ts';
import { priceOf, universe } from './loans.ts';
import type { Loan } from './loans.ts';
import { LAUNCH_HURDLE, fillTypical, projectEquityReturn } from './simulate.ts';
import type { DealInput, ManagerRule } from './simulate.ts';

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

// The pool limits that `poolError` in simulate.ts checks.
/** A pool is 50 lots of $10M. */
const POOL_LOTS = POOL / LOT;
/** At most seven lots in one industry: 15% of the pool. */
const INDUSTRY_LOTS = 7;

/**
 * The CCC lots the bargain deal starts with. The tests count CCC loans at
 * par only up to 7.5% of the pool, which is three lots, so four of these
 * seven count at their market price.
 */
const BARGAIN_CCC_LOTS = 7;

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

/** A loan on the menu at launch, with its price per 100 of par. */
interface Offer {
  loan: Loan;
  price: number;
}

/** The launch menu, the loan paying the highest spread for its price first. */
function launchOffers(seed: number): Offer[] {
  const perPrice = (o: Offer) => o.loan.spread / o.price;
  return universe(seed)
    .filter((loan) => loan.issued === 0)
    .map((loan) => ({ loan, price: priceOf(loan, loan.rating, 'normal', 0) }))
    .sort((a, b) => perPrice(b) - perPrice(a));
}

/**
 * A pool of 50 lots from `offers`, taking them in the order given. A loan
 * is passed over when the pool already holds `mostCcc` CCC lots and it is
 * one more, when its industry already has seven lots, or when it costs
 * more than is left of the $500M the deal raises.
 */
function takeInOrder(offers: Offer[], mostCcc: number): string[] {
  const loanIds: string[] = [];
  const inIndustry = INDUSTRIES.map(() => 0);
  let ccc = 0;
  let cash = POOL;
  for (const { loan, price } of offers) {
    if (loanIds.length === POOL_LOTS) break;
    const cost = (price * LOT) / 100;
    if (loan.rating === 'CCC' && ccc >= mostCcc) continue;
    if (inIndustry[loan.industry] >= INDUSTRY_LOTS) continue;
    if (cost > cash) continue;
    loanIds.push(loan.id);
    inIndustry[loan.industry] += 1;
    if (loan.rating === 'CCC') ccc += 1;
    cash -= cost;
  }
  return loanIds;
}

/**
 * The fee-heavy deal's subordinated fee on a pool: 0.65% of the pool a
 * year. In a game where equity buyers would refuse the deal at that fee,
 * it is the highest fee they accept, in steps of 0.05% down to 0.40%.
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

/**
 * A rule that sells loans in the quarter they are downgraded: every such
 * loan, or with `onlyToCcc` only the ones that fell to CCC. It reads the
 * run it is given and never changes it.
 */
function sellDowngraded(onlyToCcc: boolean): ManagerRule {
  return (run) => {
    const downgraded = new Set(
      run.quarters[run.quarter].events
        .filter((event) => event.kind === 'downgrade')
        .map((event) => event.loanId),
    );
    return run.holdings
      .filter(
        (h) => downgraded.has(h.loan.id) && (!onlyToCcc || h.status === 'CCC'),
      )
      .map((h) => ({ quarter: run.quarter, side: 'sell', loanId: h.loan.id }));
  };
}
const sellFallenToCcc = sellDowngraded(true);
const sellEveryDowngrade = sellDowngraded(false);

/**
 * The five ready-made deals of a game, always in this order:
 *
 * 1. `cautious`: every BB loan the industry limit allows, then the B loans
 *    paying the most for their price, and no CCC loan. Low fees. Sells a
 *    loan in the quarter it falls to CCC.
 * 2. `typical`: the pool `fillTypical` builds, at the default fees.
 * 3. `bargain`: the loans paying the most for their price, with seven CCC
 *    lots, at the default fees.
 * 4. `fee-heavy`: the typical pool at high fees (see `heavySubFee`).
 * 5. `quick-seller`: the typical pool at the default fees. Sells any loan
 *    in the quarter it is downgraded.
 *
 * A deal without a rule makes no trades. In all five `runDeal` reinvests
 * the idle cash the typical way, so during reinvestment every pool drifts
 * toward the typical mix of ratings.
 */
export function readyMade(seed: number): ReadyMade[] {
  const offers = launchOffers(seed);
  const rated = (rating: Rating) =>
    offers.filter((o) => o.loan.rating === rating);
  const typical = fillTypical(seed, []);
  const usual = { seniorFee: FEES.senior.default, subFee: FEES.sub.default };
  // The managers' names are invented and screened: a web search for each
  // first word on 2026-12-15 found no business of that name.
  return [
    {
      id: 'cautious',
      manager: 'Peatbarrow Loan Management',
      style:
        'Starts with as many BB loans as it can and no CCC loans, charges low fees, and sells a loan in the quarter it falls to CCC.',
      input: {
        loanIds: takeInOrder([...rated('BB'), ...rated('B')], 0),
        ...CAUTIOUS_FEES,
        trades: [],
        rule: sellFallenToCcc,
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
        loanIds: takeInOrder(offers, BARGAIN_CCC_LOTS),
        ...usual,
        trades: [],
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
        rule: sellEveryDowngrade,
      },
    },
  ];
}
