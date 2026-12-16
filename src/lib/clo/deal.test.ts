// Run: node --test src/lib/clo/deal.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CCC_LIMIT,
  EQUITY,
  FEES,
  INCENTIVE,
  LAUNCH_SPREADS,
  LOT,
  MANAGER_STAKE,
  NOTES,
  POOL,
  SOFR,
  growHurdle,
  irr,
  marketSpreads,
  ocNumerator,
  payInterest,
  payPrincipal,
  splitToEquity,
} from './deal.ts';
import type { QuarterPayments } from './deal.ts';
import { ILLUSTRATIVE_TRANCHES } from './waterfall.ts';

const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) < tol;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/** The note balances at launch, AAA first. */
const START = [310, 60, 30, 30, 25];
/** One quarter of interest on a $500M pool of loans paying 7.5% a year. */
const LESSON_INTEREST = (500 * 0.075) / 4;
/** One quarter of interest on the notes at launch: 26.615 a year. */
const NOTE_INTEREST = [4.1075, 0.87, 0.4725, 0.5475, 0.65625];

/** The lesson's deal: default fees, nothing yet paid to the equity. */
const lesson = (over: { interest?: number; numerator?: number } = {}) =>
  payInterest({
    interest: LESSON_INTEREST,
    feeBase: 500,
    balances: START,
    numerator: 500,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 45,
    ...over,
  });

/** Every dollar of interest paid out, by where it went. */
const paidOut = (p: QuarterPayments) =>
  p.seniorFee +
  p.expenses +
  sum(p.noteInterest) +
  p.diverted +
  p.subFee +
  p.incentiveFee +
  p.toEquity;

test("the deal is the lesson's, on a $500M pool", () => {
  assert.equal(POOL, 500);
  assert.equal(SOFR, 0.04);
  assert.equal(EQUITY, 45);
  assert.equal(MANAGER_STAKE, 25);
  assert.equal(LOT, 10);
  assert.equal(CCC_LIMIT, 0.075);
  assert.deepEqual(
    NOTES.map((n) => n.name),
    ['AAA', 'AA', 'A', 'BBB', 'BB'],
  );
  assert.deepEqual(
    NOTES.map((n) => n.size),
    START,
  );
  assert.deepEqual(
    NOTES.map((n) => n.spread),
    [0.013, 0.018, 0.023, 0.033, 0.065],
  );
  assert.deepEqual(
    NOTES.map((n) => n.ocMin),
    [1.45, 1.25, 1.16, 1.08, 1.05],
  );
  // Sizes are the lesson's funding mix, which is in percent of the pool.
  ILLUSTRATIVE_TRANCHES.forEach((t, i) => {
    const size = i < NOTES.length ? NOTES[i].size : EQUITY;
    assert.equal(t.name, i < NOTES.length ? NOTES[i].name : 'Equity');
    assert.equal(size, (t.size * POOL) / 100);
  });
  assert.equal(sum(NOTES.map((n) => n.size)) + EQUITY, POOL);
  // The lesson's table: a year of note interest is 26.615.
  const perYear = NOTES.map((n) => n.size * (SOFR + n.spread));
  [16.43, 3.48, 1.89, 2.19, 2.625].forEach((x, i) =>
    assert.ok(near(perYear[i], x), NOTES[i].name),
  );
  assert.ok(near(sum(perYear), 26.615));

  assert.deepEqual(FEES, {
    senior: { min: 0.001, max: 0.005, default: 0.0015 },
    sub: { min: 0.001, max: 0.01, default: 0.0035 },
  });
  assert.deepEqual(INCENTIVE, { share: 0.2, hurdle: 0.12 });
});

test("the lesson's equity income", () => {
  const { payments, balances, hurdle, tests } = lesson();
  assert.ok(near(payments.toEquity, 8.385 / 4));
  assert.ok(near(payments.toEquity, 2.09625));
  assert.equal(payments.incentiveFee, 0);
  assert.equal(tests.length, 5);
  assert.ok(tests.every((t) => t.pass));
  assert.ok(near(paidOut(payments), payments.interest));

  assert.equal(payments.interest, LESSON_INTEREST);
  assert.ok(near(payments.seniorFee, 0.1875));
  assert.ok(near(payments.subFee, 0.4375));
  payments.noteInterest.forEach((x, i) =>
    assert.ok(near(x, NOTE_INTEREST[i]), NOTES[i].name),
  );
  assert.deepEqual(payments.deferred, [0, 0, 0, 0, 0]);
  assert.equal(payments.diverted, 0);
  assert.deepEqual(balances, START);
  // The equity is still owed the rest of its 12% a year.
  assert.ok(near(hurdle, 45 - 2.09625));

  // Each test names its class and compares the pool with the notes at or
  // above it: 500 / 455 = 109.9% for BB, as in the lesson.
  assert.deepEqual(
    tests.map((t) => t.name),
    ['AAA', 'AA', 'A', 'BBB', 'BB'],
  );
  assert.deepEqual(
    tests.map((t) => t.min),
    [1.45, 1.25, 1.16, 1.08, 1.05],
  );
  [310, 370, 400, 430, 455].forEach((notes, i) =>
    assert.ok(near(tests[i].ratio, 500 / notes), tests[i].name),
  );
});

test("the lesson's failed BB test", () => {
  const { payments, balances, tests } = lesson({ numerator: 470 });
  assert.deepEqual(
    tests.map((t) => t.pass),
    [true, true, true, true, false],
  );
  assert.ok(near(tests[4].ratio, 470 / 455));
  // All that is left after the BB interest goes to the AAA notes.
  assert.ok(near(payments.diverted, 9.375 - 0.1875 - 6.65375));
  assert.ok(near(payments.diverted, 2.53375));
  assert.ok(near(balances[0], 310 - 2.53375));
  assert.deepEqual(balances.slice(1), [60, 30, 30, 25]);
  assert.equal(payments.subFee, 0);
  assert.equal(payments.toEquity, 0);
  assert.equal(payments.incentiveFee, 0);
  assert.deepEqual(payments.deferred, [0, 0, 0, 0, 0]);
  assert.ok(near(paidOut(payments), payments.interest));
});

test('a cure stops at the amount that passes the test', () => {
  // The lesson: the notes must shrink to 470 / 1.05 = 447.6, so 7.4 is
  // diverted. With 20 of interest there is cash left over after that.
  const first = lesson({ interest: 20, numerator: 470 });
  const cure = 455 - 470 / 1.05;
  assert.ok(near(cure, 7.381, 1e-3));
  assert.ok(near(first.payments.diverted, cure));
  assert.ok(near(first.balances[0], 310 - cure));
  assert.equal(first.tests[4].pass, false);
  // The rest flows on to the subordinated fee and the equity.
  assert.ok(near(first.payments.subFee, 0.4375));
  assert.ok(
    near(first.payments.toEquity, 20 - 0.1875 - 6.65375 - cure - 0.4375),
  );
  assert.ok(near(paidOut(first.payments), 20));
});

test('a cured test passes the next quarter, however the numbers round', () => {
  // Uneven balances, as a game produces, and enough interest to cure every
  // test. Measured again, each ratio can land a hair under its minimum
  // (1.0499999999999998); that must not count as a failure.
  const uneven = (x: number) => (x * Math.SQRT2) % 1;
  for (let k = 1; k <= 400; k++) {
    const deal = {
      interest: 600,
      feeBase: 500,
      numerator: 380 + 96 * uneven(k),
      seniorFee: 0.0015,
      subFee: 0.0035,
    };
    const first = payInterest({
      ...deal,
      balances: START.map((b, i) => b + 2 * uneven(k + (i + 1) / 7)),
      hurdle: 45,
    });
    assert.equal(first.tests[4].pass, false);
    assert.ok(first.payments.diverted > 0);

    const next = payInterest({
      ...deal,
      balances: first.balances,
      hurdle: first.hurdle,
    });
    assert.ok(
      next.tests.every((t) => t.pass),
      `pool of ${deal.numerator}`,
    );
    assert.equal(next.payments.diverted, 0);
    assert.deepEqual(next.balances, first.balances);
    assert.ok(near(next.tests[4].ratio, 1.05));
  }
});

test('a failed senior test leaves nothing for the classes below it', () => {
  // 440 / 310 = 141.9%, under the AAA minimum of 145%.
  const { payments, balances, tests } = lesson({ numerator: 440 });
  assert.equal(tests[0].pass, false);
  const left = 9.375 - 0.1875 - 4.1075;
  assert.ok(left < 310 - 440 / 1.45);
  assert.ok(near(payments.diverted, left));
  assert.ok(near(balances[0], 310 - left));
  // AA to BB are paid nothing, so their interest is added to what they
  // are owed.
  assert.deepEqual(payments.noteInterest.slice(1), [0, 0, 0, 0]);
  for (let i = 1; i < 5; i++) {
    assert.ok(near(payments.deferred[i], NOTE_INTEREST[i]), NOTES[i].name);
    assert.ok(near(balances[i], START[i] + NOTE_INTEREST[i]), NOTES[i].name);
  }
  assert.equal(payments.subFee, 0);
  assert.equal(payments.toEquity, 0);
  assert.ok(near(paidOut(payments), payments.interest));
  // Later tests count the notes as they now stand.
  assert.ok(near(tests[1].ratio, 440 / (balances[0] + balances[1])));
  assert.ok(near(tests[4].ratio, 440 / sum(balances)));
});

test('interest shortfall is deferred', () => {
  const { payments, balances, tests } = lesson({ interest: 6 });
  // AAA, AA and A are paid in full.
  for (let i = 0; i < 3; i++) {
    assert.ok(near(payments.noteInterest[i], NOTE_INTEREST[i]), NOTES[i].name);
    assert.equal(payments.deferred[i], 0);
    assert.equal(balances[i], START[i]);
  }
  assert.ok(near(payments.noteInterest[3], 0.3625));
  assert.ok(near(payments.deferred[3], 0.185));
  assert.equal(payments.noteInterest[4], 0);
  assert.ok(near(payments.deferred[4], 0.65625));
  // Each class that was short is owed exactly that much more.
  assert.equal(balances[3], 30 + payments.deferred[3]);
  assert.equal(balances[4], 25 + payments.deferred[4]);
  assert.equal(payments.subFee, 0);
  assert.equal(payments.toEquity, 0);
  assert.equal(payments.incentiveFee, 0);
  assert.equal(payments.diverted, 0);
  assert.ok(near(paidOut(payments), 6));
  // The tests count the deferred interest as part of the notes.
  assert.ok(near(tests[3].ratio, 500 / (400 + balances[3])));
  assert.ok(near(tests[4].ratio, 500 / sum(balances)));
  assert.ok(tests.every((t) => t.pass));
});

test('interest too small for the senior fee pays only part of it', () => {
  const { payments, balances } = lesson({ interest: 0.1 });
  assert.equal(payments.seniorFee, 0.1);
  assert.deepEqual(payments.noteInterest, [0, 0, 0, 0, 0]);
  payments.deferred.forEach((x, i) =>
    assert.ok(near(x, NOTE_INTEREST[i]), NOTES[i].name),
  );
  balances.forEach((b, i) => assert.equal(b, START[i] + payments.deferred[i]));
  assert.ok(near(paidOut(payments), 0.1));

  const none = lesson({ interest: 0 });
  assert.equal(paidOut(none.payments), 0);
  assert.equal(none.hurdle, 45);
});

test('the incentive fee takes 20% of interest above the hurdle', () => {
  const { payments, hurdle } = payInterest({
    interest: LESSON_INTEREST,
    feeBase: 500,
    balances: START,
    numerator: 500,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 1,
  });
  // 2.09625 is left for the equity: 1 up to the hurdle, 1.09625 above it.
  assert.ok(near(payments.incentiveFee, 0.2 * 1.09625));
  assert.ok(near(payments.toEquity, 1 + 0.8 * 1.09625));
  assert.equal(hurdle, 0);
  assert.ok(near(paidOut(payments), payments.interest));
});

test('fees follow the rates the manager set and the pool they are on', () => {
  const { payments } = payInterest({
    interest: LESSON_INTEREST,
    feeBase: 400,
    balances: START,
    numerator: 500,
    seniorFee: 0.0025,
    subFee: 0.005,
    hurdle: 45,
  });
  assert.ok(near(payments.seniorFee, (400 * 0.0025) / 4));
  assert.ok(near(payments.subFee, (400 * 0.005) / 4));
  assert.ok(near(paidOut(payments), payments.interest));
});

test('once the notes are repaid the interest goes to the fees and equity', () => {
  const { payments, balances, tests } = payInterest({
    interest: 1,
    feeBase: 40,
    balances: [0, 0, 0, 0, 0],
    numerator: 40,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 0,
  });
  assert.deepEqual(payments.noteInterest, [0, 0, 0, 0, 0]);
  assert.deepEqual(payments.deferred, [0, 0, 0, 0, 0]);
  assert.deepEqual(balances, [0, 0, 0, 0, 0]);
  assert.equal(payments.diverted, 0);
  // Nothing is left to cover, so every test passes.
  assert.ok(tests.every((t) => t.pass && t.ratio === Infinity));
  const left = 1 - (40 * 0.005) / 4;
  assert.ok(near(payments.incentiveFee, 0.2 * left));
  assert.ok(near(payments.toEquity, 0.8 * left));

  // With only the AAA notes repaid, the AAA test has nothing to cover
  // and the others still count what is left.
  const part = payInterest({
    interest: 4,
    feeBase: 200,
    balances: [0, 60, 30, 30, 25],
    numerator: 200,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 45,
  });
  assert.equal(part.tests[0].ratio, Infinity);
  assert.equal(part.tests[0].pass, true);
  assert.ok(near(part.tests[1].ratio, 200 / 60));
  assert.ok(near(part.tests[4].ratio, 200 / 145));
});

test('a failed test with the AAA notes repaid pays the next class', () => {
  // 100 of collateral against 60 of AA and 30 of A notes: the AA test
  // passes (100 / 60) and the A test fails (100 / 90, under 116%).
  const { payments, balances, tests } = payInterest({
    interest: 12,
    feeBase: 100,
    balances: [0, 60, 30, 0, 0],
    numerator: 100,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 45,
  });
  assert.deepEqual(
    tests.map((t) => t.pass),
    [true, true, false, true, true],
  );
  // The cure comes off the AA notes, the most senior still owed.
  const cure = 90 - 100 / 1.16;
  assert.ok(near(payments.diverted, cure));
  assert.ok(near(balances[1], 60 - cure));
  assert.deepEqual([balances[0], ...balances.slice(2)], [0, 30, 0, 0]);
  // The BBB and BB tests see the notes after the cure: 116%.
  assert.ok(near(tests[3].ratio, 1.16));
  assert.ok(near(tests[4].ratio, 1.16));
  assert.ok(payments.toEquity > 0);
  assert.ok(near(paidOut(payments), 12));
});

test('paying interest does not change what it was given', () => {
  const balances = [...START];
  payInterest({
    interest: 6,
    feeBase: 500,
    balances,
    numerator: 440,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 45,
  });
  payPrincipal(320, balances, 45);
  assert.deepEqual(balances, START);
});

test('CCC above 7.5% counts at market', () => {
  const lots = [99, 80, 70, 95, 90].map((price) => ({ par: 10, price }));
  // Par 50 against a limit of 37.5: the excess 12.5 is the 70 lot and a
  // quarter of the 80 lot, so the pool counts as
  // 500 - 12.5 + 10 x 0.7 + 2.5 x 0.8 = 496.5.
  assert.ok(
    near(
      ocNumerator({
        performingPar: 500,
        ccc: lots,
        defaultedRecovery: 0,
        principalCash: 0,
      }),
      496.5,
    ),
  );
  // The order the lots are listed in does not matter, and is left alone.
  assert.ok(
    near(
      ocNumerator({
        performingPar: 500,
        ccc: [...lots].reverse(),
        defaultedRecovery: 0,
        principalCash: 0,
      }),
      496.5,
    ),
  );
  assert.equal(lots[0].price, 99);

  // CCC par of exactly 37.5 is within the limit, whatever the prices.
  assert.equal(
    ocNumerator({
      performingPar: 500,
      ccc: [
        { par: 10, price: 70 },
        { par: 10, price: 60 },
        { par: 10, price: 50 },
        { par: 7.5, price: 40 },
      ],
      defaultedRecovery: 0,
      principalCash: 0,
    }),
    500,
  );
  assert.equal(
    ocNumerator({
      performingPar: 500,
      ccc: [],
      defaultedRecovery: 0,
      principalCash: 0,
    }),
    500,
  );
});

test('defaulted loans count at their expected recovery, cash in full', () => {
  // The lesson: 60 of 500 defaults and counts at half until it is
  // recovered, so the pool counts as 470.
  assert.equal(
    ocNumerator({
      performingPar: 440,
      ccc: [],
      defaultedRecovery: 30,
      principalCash: 0,
    }),
    470,
  );
  assert.equal(
    ocNumerator({
      performingPar: 440,
      ccc: [],
      defaultedRecovery: 30,
      principalCash: 12.5,
    }),
    482.5,
  );
});

test('hurdle split', () => {
  assert.deepEqual(splitToEquity(10, 45), {
    toEquity: 10,
    incentiveFee: 0,
    hurdle: 35,
  });
  assert.deepEqual(splitToEquity(40, 35), {
    toEquity: 39,
    incentiveFee: 1,
    hurdle: 0,
  });
  assert.deepEqual(splitToEquity(0, 45), {
    toEquity: 0,
    incentiveFee: 0,
    hurdle: 45,
  });
  assert.deepEqual(splitToEquity(10, 0), {
    toEquity: 8,
    incentiveFee: 2,
    hurdle: 0,
  });
  assert.equal(growHurdle(45), 45 * 1.12 ** 0.25);
  assert.equal(growHurdle(0), 0);
  // Four quarters of growth are one year at 12%.
  let hurdle = 45;
  for (let q = 0; q < 4; q++) hurdle = growHurdle(hurdle);
  assert.ok(near(hurdle, 45 * 1.12));
});

test('the hurdle reaches zero when the equity has earned 12% a year', () => {
  // Pay the equity 3 a quarter for two years, then exactly what clears
  // the hurdle: no incentive fee so far, and a return of exactly 12%.
  const flows = [-EQUITY];
  let hurdle: number = EQUITY;
  let fees = 0;
  const pay = (amount: number) => {
    const split = splitToEquity(amount, hurdle);
    hurdle = split.hurdle;
    fees += split.incentiveFee;
    flows.push(split.toEquity);
  };
  for (let q = 1; q <= 8; q++) {
    hurdle = growHurdle(hurdle);
    pay(3);
  }
  hurdle = growHurdle(hurdle);
  pay(hurdle);
  assert.equal(hurdle, 0);
  assert.equal(fees, 0);
  assert.ok(near(irr(flows), INCENTIVE.hurdle, 1e-9));

  // From then on the manager takes 20% of every payment.
  hurdle = growHurdle(hurdle);
  pay(5);
  assert.equal(fees, 1);
  assert.ok(irr(flows) > INCENTIVE.hurdle);
});

test('principal pays AAA first, then equity', () => {
  assert.deepEqual(payPrincipal(320, START, 45), {
    balances: [0, 50, 30, 30, 25],
    toEquity: 0,
    incentiveFee: 0,
    hurdle: 45,
  });
  // 500 repays all 455 of notes and returns the equity's 45.
  assert.deepEqual(payPrincipal(500, START, 45), {
    balances: [0, 0, 0, 0, 0],
    toEquity: 45,
    incentiveFee: 0,
    hurdle: 0,
  });
  assert.deepEqual(payPrincipal(0, START, 45), {
    balances: START,
    toEquity: 0,
    incentiveFee: 0,
    hurdle: 45,
  });
  // Deferred interest sits in a balance, so principal repays it too.
  assert.deepEqual(
    payPrincipal(100, [0, 0, 0, 30.5, 26], 45).balances,
    [0, 0, 0, 0, 0],
  );
  // Past the hurdle the manager takes 20% of what reaches the equity.
  assert.deepEqual(payPrincipal(465, START, 5), {
    balances: [0, 0, 0, 0, 0],
    toEquity: 9,
    incentiveFee: 1,
    hurdle: 0,
  });
});

test('irr', () => {
  assert.ok(near(irr([-100, 0, 0, 0, 112]), 0.12, 1e-6));
  assert.equal(irr([-45, 0, 0, 0]), -1);
  assert.ok(near(irr([-45, 50]), (50 / 45) ** 4 - 1, 1e-6));
  // Flows once a year: no compounding within the year.
  assert.ok(near(irr([-100, 112], 1), 0.12, 1e-6));
  // Money back and no more is a return of zero.
  assert.ok(near(irr([-45, 20, 25]), 0, 1e-6));
  // Less than the outlay back is a loss.
  assert.ok(near(irr([-45, 20]), (20 / 45) ** 4 - 1, 1e-6));
});

test('irr is never blank: an equity paid nothing has lost everything', () => {
  assert.equal(irr([-45]), -1);
  assert.equal(irr([]), -1);
  assert.equal(irr([-45, 0, -1, 0]), -1);
  assert.equal(irr(Array.from({ length: 33 }, (_, q) => (q ? 0 : -45))), -1);
  // Next to nothing back is next to a total loss, still a number.
  const crumbs = irr([-45, 0, 0, 0.000001]);
  assert.ok(Number.isFinite(crumbs));
  assert.ok(crumbs >= -1 && crumbs < -0.99);
  // A windfall is capped by the search range, still a number.
  const windfall = irr([-45, 4500]);
  assert.ok(Number.isFinite(windfall) && windfall > 1);
});

test('the market spreads are the launch spreads scaled, to whole basis points', () => {
  assert.deepEqual(
    LAUNCH_SPREADS,
    NOTES.map((n) => n.spread),
  );
  assert.deepEqual(marketSpreads(1), [...LAUNCH_SPREADS]);
  assert.deepEqual(marketSpreads(0.5), [0.0065, 0.009, 0.0115, 0.0165, 0.0325]);
  for (const m of [0.73, 0.87, 1.41])
    for (const s of marketSpreads(m))
      assert.ok(near(s * 10000, Math.round(s * 10000)), `${m}: ${s}`);
});

test('costs are paid right after the senior fee, from what the equity would get', () => {
  const plain = lesson();
  const costly = payInterest({
    interest: LESSON_INTEREST,
    feeBase: 500,
    balances: START,
    numerator: 500,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 45,
    expenses: 1.2,
  });
  assert.equal(plain.payments.expenses, 0);
  assert.ok(near(costly.payments.expenses, 1.2));
  assert.ok(near(costly.payments.seniorFee, plain.payments.seniorFee));
  assert.deepEqual(costly.payments.noteInterest, plain.payments.noteInterest);
  assert.ok(near(costly.payments.toEquity, plain.payments.toEquity - 1.2));
  assert.ok(near(paidOut(costly.payments), LESSON_INTEREST));

  // Costs larger than the interest take all of it, ahead of the notes.
  const broke = payInterest({
    interest: 2,
    feeBase: 500,
    balances: START,
    numerator: 500,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 45,
    expenses: 5,
  });
  assert.ok(near(broke.payments.expenses, 2 - broke.payments.seniorFee));
  assert.equal(sum(broke.payments.noteInterest), 0);
});

test('each class pays SOFR plus the spread it is given', () => {
  const spreads = marketSpreads(0.8);
  const { payments } = payInterest({
    interest: LESSON_INTEREST,
    feeBase: 500,
    balances: START,
    numerator: 500,
    seniorFee: 0.0015,
    subFee: 0.0035,
    hurdle: 45,
    spreads,
  });
  START.forEach((b, i) =>
    assert.ok(near(payments.noteInterest[i], (b * (SOFR + spreads[i])) / 4)),
  );
  // Cheaper notes leave more for the equity.
  assert.ok(payments.toEquity > lesson().payments.toEquity);
});
