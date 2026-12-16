// The deal in the CLO game in the Finance Lab: its notes and fees, the order
// in which each quarter's cash is paid, the overcollateralization tests, the
// manager's incentive fee and the equity's return. It is the CLO lesson's
// illustrative deal on a $500M pool. All money is in $ millions and every
// rate is a decimal per year. Pure and alias-free so `node --test` can run
// it.

/** Par of the loan pool the deal raises money for. */
export const POOL = 500;
/** The base rate that loans and notes pay a spread over, held fixed. */
export const SOFR = 0.04;
/** What the equity holders pay in at launch. */
export const EQUITY = 45;
/** The part of the equity the manager keeps. Outside buyers hold the rest. */
export const MANAGER_STAKE = 25;
/** Par of one lot of a loan. */
export const LOT = 10;
/** A pool is 50 lots of $10M. */
export const POOL_LOTS = POOL / LOT;
/** The most of the pool that may be lent to one industry. */
export const INDUSTRY_LIMIT = 0.15;
/** 15% of the $500M pool is $75M, so seven $10M lots of one industry. */
export const INDUSTRY_LOTS = Math.floor((INDUSTRY_LIMIT * POOL) / LOT);
/** CCC loans above this share of POOL count at market price in the tests. */
export const CCC_LIMIT = 0.075;
/**
 * The non-call period: the quarters after launch, and after a reset, in
 * which the equity can neither call, refinance nor reset the deal.
 */
export const NON_CALL = 8;
/** What refinancing costs, as a share of the notes refinanced. Illustrative. */
export const REFI_COST = 0.0025;
/** What a reset costs, as a share of all the notes. Illustrative. */
export const RESET_COST = 0.005;

export interface NoteClass {
  name: 'AAA' | 'AA' | 'A' | 'BBB' | 'BB';
  /** Principal at launch. */
  size: number;
  /** Interest paid over SOFR. */
  spread: number;
  /**
   * The lowest ratio of the pool to this class and every class above it
   * that passes this class's overcollateralization test.
   */
  ocMin: number;
}

/**
 * The notes, most senior first. Sizes and spreads are the lesson's. The
 * minimums are illustrative: with the pool counted at $470M only the BB test
 * fails, as in the lesson's example.
 */
export const NOTES: readonly NoteClass[] = [
  { name: 'AAA', size: 310, spread: 0.013, ocMin: 1.45 },
  { name: 'AA', size: 60, spread: 0.018, ocMin: 1.25 },
  { name: 'A', size: 30, spread: 0.023, ocMin: 1.16 },
  { name: 'BBB', size: 30, spread: 0.033, ocMin: 1.08 },
  { name: 'BB', size: 25, spread: 0.065, ocMin: 1.05 },
];

/**
 * The two fees the manager sets, each a share of the pool a year, with the
 * range the game allows. The defaults add up to the lesson's 0.5%. The
 * upper ends are above what real deals charge, on purpose: it is the launch
 * test, not the range, that stops a manager who asks too much.
 */
export const FEES = {
  senior: { min: 0.001, max: 0.005, default: 0.0015 },
  sub: { min: 0.001, max: 0.01, default: 0.0035 },
};

/**
 * The incentive fee, which the manager cannot change: `share` of all cash
 * paid to the equity once the equity's return since launch has reached
 * `hurdle` a year.
 */
export const INCENTIVE = { share: 0.2, hurdle: 0.12 };

/** Each class's spread at launch, in NOTES order. */
export const LAUNCH_SPREADS: readonly number[] = NOTES.map((n) => n.spread);

/**
 * Each class's spread in a note market `multiple` times as wide as at
 * launch, to whole basis points.
 */
export function marketSpreads(multiple: number): number[] {
  return LAUNCH_SPREADS.map((s) => Math.round(s * multiple * 10000) / 10000);
}

/** What backs the notes in one quarter. */
export interface Collateral {
  /** Par of the loans that have not defaulted, CCC loans included. */
  performingPar: number;
  /** Each CCC position: its par, and its market price per 100 of par. */
  ccc: { par: number; price: number }[];
  /** What the defaulted loans are expected to pay, not yet received. */
  defaultedRecovery: number;
  /** Repaid principal the deal holds as cash. */
  principalCash: number;
}

/**
 * The pool as the overcollateralization tests count it. Loans count at par,
 * cash in full, and defaulted loans at their expected recovery. CCC par
 * above 7.5% of the $500M pool counts at its market price instead of par,
 * taking the lowest-priced CCC loans first.
 */
export function ocNumerator(c: Collateral): number {
  const cccPar = c.ccc.reduce((sum, lot) => sum + lot.par, 0);
  let excess = Math.max(0, cccPar - CCC_LIMIT * POOL);
  let markdown = 0;
  for (const lot of [...c.ccc].sort((a, b) => a.price - b.price)) {
    if (excess <= 0) break;
    const par = Math.min(lot.par, excess);
    markdown += par * (1 - lot.price / 100);
    excess -= par;
  }
  return c.performingPar - markdown + c.defaultedRecovery + c.principalCash;
}

/** One class's overcollateralization test in one quarter. */
export interface TestResult {
  /** The note class. */
  name: string;
  /**
   * The pool divided by this class and every class above it, measured after
   * this class's interest and before any cash the test diverts. Infinity
   * once all of those notes are repaid.
   */
  ratio: number;
  /** The lowest ratio that passes. */
  min: number;
  pass: boolean;
}

/** Where one quarter's interest went. Each list is in NOTES order. */
export interface QuarterPayments {
  /** Interest collected from the loans. */
  interest: number;
  seniorFee: number;
  /** Costs of refinancing or a reset, paid right after the senior fee. */
  expenses: number;
  /** Interest paid to each class. */
  noteInterest: number[];
  /** Interest each class was owed and not paid, added to its balance. */
  deferred: number[];
  /** Interest used to repay notes because a test failed. */
  diverted: number;
  subFee: number;
  incentiveFee: number;
  toEquity: number;
}

/**
 * Repay notes from the most senior class down, changing `balances` in
 * place. Returns what is left once every note is repaid.
 */
function repayNotes(amount: number, balances: number[]): number {
  let left = amount;
  for (let i = 0; i < balances.length && left > 0; i++) {
    const paid = Math.min(left, balances[i]);
    balances[i] -= paid;
    left -= paid;
  }
  return left;
}

/**
 * Amounts closer than this are the same amount: a test cured to exactly
 * its minimum passes whichever way the division rounds, and a lot that
 * costs exactly the cash left can be bought.
 */
export const ROUNDING = 1e-9;

/**
 * Pay out one quarter's interest in the deal's order: the senior fee, then
 * any `expenses` owed, then each class of notes from AAA down, then the
 * subordinated fee, then the equity, with the incentive fee taken from the
 * equity's part. Each class pays SOFR plus its entry in `spreads` (the
 * launch spreads unless the notes were refinanced).
 *
 * Each fee is its yearly rate on `feeBase`, a quarter at a time. A class
 * that cannot be paid all its interest is owed the shortfall as extra
 * principal. After each class's interest comes that class's test,
 * `numerator` (from `ocNumerator`) over the balances of that class and
 * above. A failed test sends what cash is left to repay notes, AAA first,
 * until the ratio is back at the minimum; only cash beyond that flows on.
 *
 * `balances` is what each class is owed, in NOTES order. `hurdle` is what
 * the equity must still be paid to have earned 12% a year (see
 * `growHurdle`). Returns both as they stand after the payments.
 */
export function payInterest(a: {
  interest: number;
  feeBase: number;
  balances: number[];
  numerator: number;
  seniorFee: number;
  subFee: number;
  hurdle: number;
  spreads?: readonly number[];
  expenses?: number;
}): {
  payments: QuarterPayments;
  balances: number[];
  hurdle: number;
  tests: TestResult[];
} {
  const balances = [...a.balances];
  let left = a.interest;
  /** Pay as much of `due` as the cash left allows. */
  const pay = (due: number) => {
    const paid = Math.min(left, due);
    left -= paid;
    return paid;
  };

  const seniorFee = pay((a.feeBase * a.seniorFee) / 4);
  const expenses = pay(a.expenses ?? 0);
  const spreads = a.spreads ?? LAUNCH_SPREADS;
  const noteInterest: number[] = [];
  const deferred: number[] = [];
  const tests: TestResult[] = [];
  let diverted = 0;
  NOTES.forEach((note, i) => {
    const due = (balances[i] * (SOFR + spreads[i])) / 4;
    const paid = pay(due);
    noteInterest.push(paid);
    deferred.push(due - paid);
    balances[i] += due - paid;

    let covered = 0;
    for (let k = 0; k <= i; k++) covered += balances[k];
    const ratio = covered > 0 ? a.numerator / covered : Infinity;
    const pass = ratio >= note.ocMin - ROUNDING;
    tests.push({ name: note.name, ratio, min: note.ocMin, pass });
    if (!pass) {
      // The notes must shrink to numerator / ocMin for the test to pass.
      const cure = pay(covered - a.numerator / note.ocMin);
      repayNotes(cure, balances);
      diverted += cure;
    }
  });
  const subFee = pay((a.feeBase * a.subFee) / 4);
  const equity = splitToEquity(left, a.hurdle);

  return {
    payments: {
      interest: a.interest,
      seniorFee,
      expenses,
      noteInterest,
      deferred,
      diverted,
      subFee,
      incentiveFee: equity.incentiveFee,
      toEquity: equity.toEquity,
    },
    balances,
    hurdle: equity.hurdle,
    tests,
  };
}

/**
 * Pay out principal: it repays the notes from AAA down, and once every note
 * is repaid the rest goes to the equity, less the incentive fee.
 */
export function payPrincipal(
  amount: number,
  balances: number[],
  hurdle: number,
): {
  balances: number[];
  toEquity: number;
  incentiveFee: number;
  hurdle: number;
} {
  const after = [...balances];
  const left = repayNotes(amount, after);
  return { balances: after, ...splitToEquity(left, hurdle) };
}

/**
 * Split cash that has reached the equity. The equity keeps all of it up to
 * `hurdle`, the amount it is still owed to have earned 12% a year. Of
 * anything above that the manager takes 20% as the incentive fee. Returns
 * the hurdle that is left.
 */
export function splitToEquity(
  amount: number,
  hurdle: number,
): { toEquity: number; incentiveFee: number; hurdle: number } {
  const below = Math.min(amount, hurdle);
  const incentiveFee = INCENTIVE.share * (amount - below);
  return {
    toEquity: amount - incentiveFee,
    incentiveFee,
    hurdle: hurdle - below,
  };
}

/**
 * One quarter of growth at 12% a year on what the equity is still owed.
 * The hurdle starts at the 45 the equity paid in; call this once at the
 * start of each quarter, before that quarter's payments. The hurdle reaches
 * zero exactly when the cash paid to the equity gives a return of 12% a
 * year since launch.
 */
export function growHurdle(hurdle: number): number {
  return hurdle * (1 + INCENTIVE.hurdle) ** 0.25;
}

/**
 * The internal rate of return of `flows` as a rate per year: the discount
 * rate at which they are worth zero today. `flows[0]` is the outlay, a
 * negative number, and each later entry is the cash received one period
 * further on. Returns -1, a total loss, when nothing is ever received. The
 * rate is searched between -99% and +100% a period, so the answer is always
 * a number.
 */
export function irr(flows: number[], periodsPerYear = 4): number {
  if (!flows.slice(1).some((flow) => flow > 0)) return -1;
  const valueAt = (rate: number) =>
    flows.reduce((sum, flow, t) => sum + flow / (1 + rate) ** t, 0);
  // With the outlay first, the value falls as the rate rises: halve the
  // range until the two ends meet.
  let low = -0.99;
  let high = 1;
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2;
    if (valueAt(mid) > 0) low = mid;
    else high = mid;
  }
  return (1 + (low + high) / 2) ** periodsPerYear - 1;
}
