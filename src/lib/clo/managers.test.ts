// Run: node --test src/lib/clo/managers.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CCC_LIMIT, FEES, LOT, POOL } from './deal.ts';
import { QUARTERS, REINVEST_QUARTERS, drawEconomy } from './economy.ts';
import type { Rating } from './economy.ts';
import { priceOf, universe } from './loans.ts';
import type { Loan } from './loans.ts';
import { readyMade } from './managers.ts';
import type { ReadyMade } from './managers.ts';
import {
  LAUNCH_HURDLE,
  fillTypical,
  poolError,
  projectEquityReturn,
  runDeal,
} from './simulate.ts';
import type { DealRun, Trade } from './simulate.ts';

/** The whole numbers from `from` to `to`, both included. */
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

const IDS = ['cautious', 'typical', 'bargain', 'fee-heavy', 'quick-seller'];
/** The fee-heavy deal's fees wherever equity buyers accept them. */
const HEAVY = { senior: 0.002, sub: 0.0065 };
/** Fees move in steps of 0.05% of the pool a year. */
const FEE_STEP = 0.0005;

const dealOf = (seed: number, id: string): ReadyMade =>
  readyMade(seed).find((d) => d.id === id)!;
/** The launch test's return for a ready-made deal. */
const projected = (seed: number, d: ReadyMade) =>
  projectEquityReturn(seed, d.input.loanIds, d.input.seniorFee, d.input.subFee);
const fees = (d: ReadyMade) => [d.input.seniorFee, d.input.subFee];
/** The loans on the menu at launch. */
const launchLoans = (seed: number) =>
  universe(seed).filter((loan) => loan.issued === 0);
/** A deal's starting pool as loans. */
const poolOf = (seed: number, d: ReadyMade): Loan[] => {
  const menu = launchLoans(seed);
  return d.input.loanIds.map((id) => menu.find((loan) => loan.id === id)!);
};
/** Whether a pool holds a loan. Each call of `universe` makes new objects. */
const holds = (pool: Loan[], loan: Loan) =>
  pool.some((held) => held.id === loan.id);
const lots = (pool: Loan[], rating: Rating) =>
  pool.filter((loan) => loan.rating === rating).length;
const inIndustry = (pool: Loan[], industry: number) =>
  pool.filter((loan) => loan.industry === industry).length;
const averageSpread = (pool: Loan[]) =>
  sum(pool.map((loan) => loan.spread)) / pool.length;
/** The spread a loan pays for each dollar it costs at launch. */
const perPrice = (loan: Loan) =>
  loan.spread / priceOf(loan, loan.rating, 'normal', 0);
/**
 * The launch loans of `rating` left out of `pool` although they pay more
 * for their price than a loan of that rating the pool holds.
 */
const passedOver = (seed: number, pool: Loan[], ratings: Rating[]) => {
  const counted = (loan: Loan) => ratings.includes(loan.rating);
  const lowest = Math.min(...pool.filter(counted).map(perPrice));
  return launchLoans(seed).filter(
    (loan) => counted(loan) && !holds(pool, loan) && perPrice(loan) > lowest,
  );
};

/** The loans downgraded in the quarter a rule is called for. */
const downgraded = (run: DealRun) =>
  run.quarters[run.quarter].events
    .filter((e) => e.kind === 'downgrade')
    .map((e) => e.loanId);

/**
 * Run a ready-made deal with a rule to the end. Each call of the rule is
 * noted: the run it was shown, copied before the call, and its answer. The
 * rule must leave the run it is shown as it found it.
 */
function watch(seed: number, d: ReadyMade) {
  const rule = d.input.rule!;
  const calls: { shown: DealRun; trades: Trade[] }[] = [];
  const run = runDeal(
    {
      ...d.input,
      seed,
      rule: (shown) => {
        const before = structuredClone(shown);
        const trades = rule(shown);
        assert.deepEqual(shown, before, `${d.id}, quarter ${shown.quarter}`);
        calls.push({ shown: before, trades });
        return trades;
      },
    },
    QUARTERS,
  );
  return { run, calls };
}

test('five deals in a fixed order', () => {
  for (const seed of [1, 7, 20]) {
    const deals = readyMade(seed);
    assert.deepEqual(
      deals.map((d) => d.id),
      IDS,
    );
    for (const d of deals) assert.deepEqual(d.input.trades, []);
    // Only the cautious manager and the quick seller trade.
    assert.deepEqual(
      deals.map((d) => typeof d.input.rule),
      ['function', 'undefined', 'undefined', 'undefined', 'function'],
    );
  }
});

test('five deals that all launch', () => {
  for (const seed of range(1, 20))
    for (const d of readyMade(seed)) {
      const where = `${d.id}, seed ${seed}`;
      assert.equal(poolError(seed, d.input.loanIds), null, where);
      assert.ok(projected(seed, d) >= LAUNCH_HURDLE, where);
      assert.equal(runDeal({ ...d.input, seed }, 0).holdings.length, 50, where);
      const { seniorFee, subFee } = d.input;
      assert.ok(seniorFee >= FEES.senior.min && seniorFee <= FEES.senior.max);
      assert.ok(subFee >= FEES.sub.min && subFee <= FEES.sub.max);
    }
});

test('they differ', () => {
  const seed = 7;
  const [cautious, typical, bargain, feeHeavy, quickSeller] = readyMade(seed);
  const sorted = (d: ReadyMade) => [...d.input.loanIds].sort();
  assert.notDeepEqual(sorted(cautious), sorted(typical));
  assert.notDeepEqual(sorted(bargain), sorted(typical));
  assert.notDeepEqual(sorted(cautious), sorted(bargain));
  // Three deals hold the typical pool: fees and trades tell them apart.
  assert.deepEqual(typical.input.loanIds, fillTypical(seed, []));
  assert.deepEqual(feeHeavy.input.loanIds, typical.input.loanIds);
  assert.deepEqual(quickSeller.input.loanIds, typical.input.loanIds);
  // On that one pool the fee-heavy deal projects the lowest return.
  assert.ok(projected(seed, feeHeavy) < projected(seed, typical));
  assert.ok(projected(seed, feeHeavy) < projected(seed, quickSeller));
});

test('fees', () => {
  for (const seed of range(1, 20)) {
    const [cautious, typical, bargain, feeHeavy, quickSeller] = readyMade(seed);
    assert.deepEqual(fees(cautious), [0.001, 0.0025]);
    for (const d of [typical, bargain, quickSeller])
      assert.deepEqual(fees(d), [FEES.senior.default, FEES.sub.default]);
    assert.deepEqual(fees(feeHeavy), [HEAVY.senior, HEAVY.sub]);
  }
});

test('the fee-heavy deal asks less where its usual fees would stop the launch', () => {
  // The games in which equity buyers refuse a typical pool at 0.20% / 0.65%.
  const refused = range(1, 150).filter(
    (seed) =>
      projectEquityReturn(
        seed,
        fillTypical(seed, []),
        HEAVY.senior,
        HEAVY.sub,
      ) < LAUNCH_HURDLE,
  );
  assert.ok(refused.length > 0);
  for (const seed of refused) {
    const feeHeavy = dealOf(seed, 'fee-heavy');
    const { loanIds, seniorFee, subFee } = feeHeavy.input;
    assert.equal(seniorFee, HEAVY.senior);
    // A whole number of steps under 0.65%, and still above the typical fee.
    const steps = (HEAVY.sub - subFee) / FEE_STEP;
    assert.ok(steps > 0.5 && Math.abs(steps - Math.round(steps)) < 1e-6);
    assert.ok(subFee > FEES.sub.default);
    assert.ok(projected(seed, feeHeavy) >= LAUNCH_HURDLE, `seed ${seed}`);
    // One step more and equity buyers would refuse.
    assert.ok(
      projectEquityReturn(seed, loanIds, seniorFee, subFee + FEE_STEP) <
        LAUNCH_HURDLE,
      `seed ${seed}`,
    );
    // It is still the dearest of the three deals on the typical pool.
    assert.ok(
      projected(seed, feeHeavy) < projected(seed, dealOf(seed, 'typical')),
    );
  }
});

test('each pool follows its style', () => {
  for (const seed of range(1, 20)) {
    const [cautious, typical, bargain] = readyMade(seed).map((d) =>
      poolOf(seed, d),
    );

    // Cautious: no CCC loan, and every BB loan unless seven BB loans already
    // fill its industry. The rest are the best-paying B loans.
    assert.equal(lots(cautious, 'CCC'), 0);
    assert.ok(lots(cautious, 'BB') > 2 * lots(typical, 'BB'), `seed ${seed}`);
    for (const loan of launchLoans(seed))
      if (loan.rating === 'BB' && !holds(cautious, loan))
        assert.equal(
          cautious.filter(
            (held) => held.rating === 'BB' && held.industry === loan.industry,
          ).length,
          7,
        );
    for (const loan of passedOver(seed, cautious, ['B']))
      assert.equal(inIndustry(cautious, loan.industry), 7, `seed ${seed}`);

    // Bargain: seven CCC lots, more than the tests count at par, and
    // otherwise the loans that pay the most for their price.
    assert.equal(lots(bargain, 'CCC'), 7);
    assert.ok(lots(bargain, 'CCC') * LOT > CCC_LIMIT * POOL);
    for (const loan of passedOver(seed, bargain, ['BB', 'B', 'CCC']))
      assert.ok(
        loan.rating === 'CCC' || inIndustry(bargain, loan.industry) === 7,
        `seed ${seed}`,
      );

    // The safer the pool, the less it pays.
    assert.ok(averageSpread(cautious) < averageSpread(typical));
    assert.ok(averageSpread(typical) < averageSpread(bargain));
  }
});

test('one economy', () => {
  for (const seed of [7, 14]) {
    const deals = readyMade(seed);
    const runs = deals.map((d) => runDeal({ ...d.input, seed }, QUARTERS));
    const { states } = drawEconomy(seed);
    for (const run of runs) {
      assert.equal(run.done, true);
      assert.deepEqual(
        run.quarters.map((r) => r.state),
        states,
      );
    }
    // The same economy, five different results.
    const returns = runs.map((run) => run.result!.equityIrr);
    assert.equal(new Set(returns).size, 5, `seed ${seed}`);
    // Higher fees on the same pool with the same trades leave less.
    assert.ok(
      returns[IDS.indexOf('fee-heavy')] < returns[IDS.indexOf('typical')],
    );
  }
});

test('the quick seller sells every loan in the quarter it is downgraded', () => {
  let sales = 0;
  for (const seed of range(1, 5)) {
    const quickSeller = dealOf(seed, 'quick-seller');
    const { run, calls } = watch(seed, quickSeller);
    assert.deepEqual(
      calls.map((c) => c.shown.quarter),
      range(1, REINVEST_QUARTERS),
    );
    for (const { shown, trades } of calls) {
      assert.ok(trades.every((t) => t.side === 'sell'));
      const sold = trades.map((t) => t.loanId);
      assert.deepEqual([...sold].sort(), downgraded(shown).sort());
      sales += sold.length;
      // The sale is carried out: the loan is gone before the idle cash is
      // spent, and the idle cash does not buy it back.
      const open = runDeal({ ...quickSeller.input, seed }, shown.quarter);
      for (const id of sold) {
        assert.ok(shown.holdings.some((h) => h.loan.id === id));
        assert.ok(!open.holdings.some((h) => h.loan.id === id));
        assert.ok(!run.quarters[shown.quarter].autoBought.includes(id));
      }
    }
  }
  assert.ok(sales > 0);
});

test('the cautious manager sells a loan in the quarter it falls to CCC', () => {
  let sales = 0;
  let kept = 0;
  for (const seed of range(1, 5)) {
    const cautious = dealOf(seed, 'cautious');
    const { calls } = watch(seed, cautious);
    assert.equal(calls.length, REINVEST_QUARTERS);
    for (const { shown, trades } of calls) {
      assert.ok(trades.every((t) => t.side === 'sell'));
      const sold = trades.map((t) => t.loanId);
      const fallen = downgraded(shown).filter(
        (id) => shown.holdings.find((h) => h.loan.id === id)!.status === 'CCC',
      );
      assert.deepEqual([...sold].sort(), fallen.sort());
      sales += sold.length;
      // A loan downgraded from BB to B stays.
      kept += downgraded(shown).length - fallen.length;
      const open = runDeal({ ...cautious.input, seed }, shown.quarter);
      for (const id of sold)
        assert.ok(!open.holdings.some((h) => h.loan.id === id));
    }
  }
  assert.ok(sales > 0);
  assert.ok(kept > 0);
});

test('a rule leaves the run it is shown unchanged', () => {
  for (const seed of range(1, 5))
    for (const id of ['cautious', 'quick-seller']) {
      const d = dealOf(seed, id);
      // `watch` compares the run with a copy made before each call.
      const { calls } = watch(seed, d);
      assert.equal(calls.length, REINVEST_QUARTERS);
      assert.ok(
        calls.some((c) => c.trades.length > 0),
        `${d.id}, ${seed}`,
      );
    }
});

test('managers have invented names and one-sentence styles', () => {
  const deals = readyMade(7);
  const names = deals.map((d) => d.manager);
  assert.equal(new Set(names).size, 5);
  for (const name of names) {
    const words = name.split(' ');
    assert.ok(words.length === 2 || words.length === 3, name);
    // The plan's example name is a real place that many firms are named for.
    assert.ok(!/larchmont/i.test(name));
  }
  // No company in a game carries a manager's invented word.
  for (const seed of range(1, 20))
    for (const loan of universe(seed))
      for (const name of names)
        assert.notEqual(loan.name.split(' ')[0], name.split(' ')[0]);

  for (const { style } of deals) {
    // One sentence, with no dash for a pause.
    assert.match(style, /^[A-Z][^.!?]*\.$/);
    assert.ok(!/[\u2013\u2014]/.test(style));
  }
  assert.match(dealOf(7, 'bargain').style, /highest-paying loans/);

  // The names and styles are the same in every game.
  const cards = (seed: number) =>
    readyMade(seed).map(({ id, manager, style }) => ({ id, manager, style }));
  assert.deepEqual(cards(8), cards(7));
});

test('the same seed gives the same five deals', () => {
  assert.deepEqual(readyMade(7), readyMade(7));
  assert.notDeepEqual(
    readyMade(8).map((d) => d.input.loanIds),
    readyMade(7).map((d) => d.input.loanIds),
  );
  // Each deal has its own list of loans, though three hold the same pool.
  const [, typical, , feeHeavy, quickSeller] = readyMade(7);
  typical.input.loanIds.pop();
  assert.equal(feeHeavy.input.loanIds.length, 50);
  assert.equal(quickSeller.input.loanIds.length, 50);
});
