// Run: node --test src/lib/clo/simulate.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CCC_LIMIT,
  EQUITY,
  FEES,
  LAUNCH_SPREADS,
  LOT,
  MANAGER_STAKE,
  NON_CALL,
  NOTES,
  POOL,
  REFI_COST,
  RESET_COST,
  SOFR,
  irr,
  ocNumerator,
  payInterest,
  payPrincipal,
} from './deal.ts';
import type { QuarterPayments } from './deal.ts';
import {
  INDUSTRIES,
  LONGEST,
  QUARTERS,
  RECOVERY,
  REINVEST_QUARTERS,
  drawEconomy,
} from './economy.ts';
import { fateOf, priceOf, universe } from './loans.ts';
import {
  LAUNCH_HURDLE,
  endOf,
  fillTypical,
  launchMenu as menuAtLaunch,
  poolError,
  projectEquityReturn,
  runDeal,
  tradeError,
} from './simulate.ts';
import type {
  DealInput,
  DealRun,
  EquityAction,
  Holding,
  ManagerRule,
  QuarterRecord,
  Trade,
} from './simulate.ts';

const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) < tol;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
/** The whole numbers from `from` to `to`, both included. */
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** A typical pool at the default fees, with no trades. */
const deal = (seed: number, over: Partial<DealInput> = {}): DealInput => ({
  seed,
  loanIds: fillTypical(seed, []),
  seniorFee: FEES.senior.default,
  subFee: FEES.sub.default,
  trades: [],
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

/** What a lot costs to buy, or brings in when sold. */
const worth = (h: Holding) => (h.price * h.par) / 100;
const ids = (hs: Holding[]) => hs.map((h) => h.loan.id);
const buy = (quarter: number, loanId: string): Trade => ({
  quarter,
  side: 'buy',
  loanId,
});
const sell = (quarter: number, loanId: string): Trade => ({
  quarter,
  side: 'sell',
  loanId,
});

/** The 90 loans on the menu at launch, with their prices. */
const launchMenu = (seed: number) =>
  universe(seed)
    .filter((loan) => loan.issued === 0)
    .map((loan) => ({
      loan,
      price: priceOf(loan, loan.rating, 'normal', 0),
    }));

/**
 * The note balances once a quarter's interest is paid: interest a class was
 * owed and not paid is added to it, and diverted cash repays from AAA down.
 */
function afterInterest(before: QuarterRecord, now: QuarterRecord): number[] {
  const balances = before.balances.map((b, i) => b + now.payments.deferred[i]);
  let left = now.payments.diverted;
  for (let i = 0; i < balances.length; i++) {
    const paid = Math.min(left, balances[i]);
    balances[i] -= paid;
    left -= paid;
  }
  return balances;
}

/**
 * Whether every test would pass at the balances left after the quarter's
 * diversion. The pool as the tests counted it is read back from the most
 * senior class still owed money: its ratio times what it was owed.
 */
function cured(before: QuarterRecord, now: QuarterRecord): boolean {
  const owed = before.balances.map((b, i) => b + now.payments.deferred[i]);
  const top = owed.findIndex((b) => b > 0);
  if (top < 0) return true;
  const pool = now.tests[top].ratio * owed[top];
  let covered = 0;
  return afterInterest(before, now).every((b, i) => {
    covered += b;
    return covered === 0 || pool / covered >= NOTES[i].ocMin - 1e-9;
  });
}

test('the launch hurdle is 12% a year', () => {
  assert.equal(LAUNCH_HURDLE, 0.12);
});

test('the same input gives the same game', () => {
  const input = deal(42);
  const first = runDeal(input, QUARTERS);
  assert.deepEqual(runDeal(input, QUARTERS), first);
  assert.deepEqual(runDeal(deal(42), QUARTERS), first);
  assert.equal(first.quarter, QUARTERS);
  assert.equal(first.done, true);
  assert.equal(first.quarters.length, QUARTERS + 1);
  first.quarters.forEach((record, q) => assert.equal(record.quarter, q));
  // Another seed is another game.
  assert.notDeepEqual(runDeal(deal(43), QUARTERS).result, first.result);
});

test('the launch menu is what an empty deal could buy in quarter 0', () => {
  for (const seed of range(1, 20))
    assert.deepEqual(
      menuAtLaunch(seed),
      runDeal(deal(seed, { loanIds: [] }), 0).menu,
      `seed ${seed}`,
    );
});

test('the launch buys the pool at menu prices', () => {
  const input = deal(42);
  const run = runDeal(input, 0);
  assert.equal(run.quarter, 0);
  assert.equal(run.state, 'normal');
  assert.equal(run.done, false);
  assert.equal(run.result, null);

  assert.equal(input.loanIds.length, 50);
  assert.deepEqual(ids(run.holdings), input.loanIds);
  for (const h of run.holdings) {
    assert.equal(h.par, LOT);
    assert.equal(h.status, h.loan.rating);
    assert.equal(h.price, priceOf(h.loan, h.loan.rating, 'normal', 0));
  }
  // The money left over stays in the deal as cash.
  assert.ok(near(run.cash, POOL - sum(run.holdings.map(worth))));
  assert.ok(run.cash >= 0);

  // The menu is the other 40 launch loans, a lot of each.
  assert.equal(run.menu.length, 40);
  for (const h of run.menu) {
    assert.equal(h.loan.issued, 0);
    assert.equal(h.par, LOT);
    assert.ok(!input.loanIds.includes(h.loan.id));
  }

  // Quarter 0 pays nothing and measures no test.
  assert.equal(run.quarters.length, 1);
  const [launch] = run.quarters;
  assert.equal(launch.quarter, 0);
  assert.equal(launch.state, 'normal');
  assert.deepEqual(launch.events, []);
  assert.equal(launch.payments.interest, 0);
  assert.equal(paidOut(launch.payments), 0);
  assert.deepEqual(launch.payments.noteInterest, [0, 0, 0, 0, 0]);
  assert.deepEqual(launch.payments.deferred, [0, 0, 0, 0, 0]);
  assert.deepEqual(launch.principal, {
    toNotes: 0,
    toEquity: 0,
    incentiveFee: 0,
  });
  assert.deepEqual(launch.tests, []);
  assert.deepEqual(
    launch.balances,
    NOTES.map((n) => n.size),
  );
  assert.equal(launch.poolPar, POOL);
  assert.equal(launch.cash, run.cash);
  assert.deepEqual(launch.autoBought, []);
});

test('upTo is clamped, and the result comes only at the end', () => {
  const input = deal(42);
  const end = runDeal(input, QUARTERS);
  assert.deepEqual(runDeal(input, 99), end);
  assert.deepEqual(runDeal(input, Infinity), end);
  const launch = runDeal(input, 0);
  assert.deepEqual(runDeal(input, -5), launch);
  assert.deepEqual(runDeal(input, NaN), launch);
  assert.deepEqual(runDeal(input, 4.7), runDeal(input, 4));
  for (const q of range(0, QUARTERS - 1)) {
    const run = runDeal(input, q);
    assert.equal(run.quarter, q);
    assert.equal(run.quarters.length, q + 1);
    assert.equal(run.done, false);
    assert.equal(run.result, null);
  }
  assert.ok(end.result !== null);
});

test('a quarter already played does not change as the game moves on', () => {
  for (const seed of [3, 42]) {
    const input = deal(seed);
    const end = runDeal(input, QUARTERS);
    for (const q of [0, 1, 7, 16, 17, 25])
      assert.deepEqual(
        runDeal(input, q).quarters,
        end.quarters.slice(0, q + 1),
      );
  }
});

test('payments always add up', () => {
  for (const seed of range(1, 50)) {
    const { quarters } = runDeal(deal(seed), QUARTERS);
    assert.equal(quarters.length, QUARTERS + 1);
    for (const now of quarters.slice(1)) {
      const before = quarters[now.quarter - 1];
      const p = now.payments;
      const where = `seed ${seed}, quarter ${now.quarter}`;
      assert.ok(p.interest > 0, where);
      // Every dollar of interest collected went somewhere.
      assert.ok(near(paidOut(p), p.interest), where);
      // Each class was paid or deferred exactly what it was owed.
      NOTES.forEach((note, i) => {
        const due = (before.balances[i] * (SOFR + note.spread)) / 4;
        assert.ok(near(p.noteInterest[i] + p.deferred[i], due), where);
      });
      // The notes grow by deferred interest and shrink by what repaid them.
      assert.ok(
        near(
          sum(now.balances),
          sum(before.balances) +
            sum(p.deferred) -
            p.diverted -
            now.principal.toNotes,
        ),
        where,
      );
      if (now.quarter <= REINVEST_QUARTERS) {
        assert.deepEqual(
          now.principal,
          { toNotes: 0, toEquity: 0, incentiveFee: 0 },
          where,
        );
        afterInterest(before, now).forEach((b, i) =>
          assert.ok(near(b, now.balances[i]), where),
        );
      }
      assert.ok(
        now.balances.every((b) => b >= 0),
        where,
      );
      assert.ok(now.cash >= 0 && now.poolPar >= 0, where);
    }
  }
});

test('a downturn diverts cash from the equity', () => {
  let diverting = 0;
  for (const seed of range(1, 300)) {
    const { quarters } = runDeal(deal(seed), QUARTERS);
    let diverted = false;
    for (const now of quarters.slice(1)) {
      if (now.payments.diverted <= 0) continue;
      diverted = true;
      const where = `seed ${seed}, quarter ${now.quarter}`;
      assert.ok(
        now.tests.some((t) => !t.pass),
        where,
      );
      // The equity is paid only once the diverted cash has cured the tests.
      assert.ok(
        now.payments.toEquity === 0 || cured(quarters[now.quarter - 1], now),
        where,
      );
    }
    if (diverted) diverting += 1;
  }
  assert.ok(diverting > 0);
});

test('the result adds up', () => {
  const seeds = range(1, 40);
  let failing = 0;
  for (const seed of seeds) {
    const run = runDeal(deal(seed), QUARTERS);
    assert.equal(run.done, true);
    const result = run.result!;
    const { quarters } = run;

    assert.equal(result.equityCash.length, QUARTERS + 1);
    assert.equal(result.equityCash[0], 0);
    quarters.forEach((r, q) =>
      assert.equal(
        result.equityCash[q],
        r.payments.toEquity + r.principal.toEquity,
      ),
    );
    assert.ok(
      near(result.fees.senior, sum(quarters.map((r) => r.payments.seniorFee))),
    );
    assert.ok(
      near(result.fees.sub, sum(quarters.map((r) => r.payments.subFee))),
    );
    assert.ok(
      near(
        result.fees.incentive,
        sum(
          quarters.map(
            (r) => r.payments.incentiveFee + r.principal.incentiveFee,
          ),
        ),
      ),
    );
    assert.ok(result.fees.senior > 0 && result.fees.sub > 0);

    assert.ok(
      near(
        result.stakeGain,
        (MANAGER_STAKE / EQUITY) * sum(result.equityCash) - MANAGER_STAKE,
      ),
    );
    assert.ok(
      near(
        result.managerScore,
        result.fees.senior +
          result.fees.sub +
          result.fees.incentive +
          result.stakeGain,
      ),
    );
    assert.ok(
      near(result.equityIrr, irr([-EQUITY, ...result.equityCash.slice(1)])),
    );
    assert.deepEqual(
      result.failedQuarters,
      quarters
        .filter((r) => r.tests.some((t) => !t.pass))
        .map((r) => r.quarter),
    );
    if (result.failedQuarters.length > 0) failing += 1;
  }
  // Some games meet a recession that fails the tests, and some do not.
  assert.ok(failing > 0 && failing < seeds.length, `${failing} failing`);
});

test('an equity that is paid nothing shows a return of -100%', () => {
  // A senior fee of 100% of the pool a year takes all the interest, so the
  // notes are never paid theirs and the pool never covers what they are owed.
  const run = runDeal(deal(42, { seniorFee: 1 }), QUARTERS);
  const result = run.result!;
  assert.deepEqual(
    result.equityCash,
    range(0, QUARTERS).map(() => 0),
  );
  assert.equal(result.equityIrr, -1);
  assert.equal(result.stakeGain, -MANAGER_STAKE);
  assert.equal(result.fees.sub, 0);
  assert.equal(result.fees.incentive, 0);
  assert.ok(near(result.managerScore, result.fees.senior - MANAGER_STAKE));
});

test('launch test', () => {
  for (const seed of range(1, 20)) {
    const pool = fillTypical(seed, []);
    const projected = projectEquityReturn(
      seed,
      pool,
      FEES.senior.default,
      FEES.sub.default,
    );
    assert.ok(projected >= LAUNCH_HURDLE, `seed ${seed}: ${projected}`);

    // Higher fees leave the equity a lower return.
    const bySubFee = [0.001, 0.002, 0.003, 0.004, 0.005].map((subFee) =>
      projectEquityReturn(seed, pool, FEES.senior.default, subFee),
    );
    for (let i = 1; i < bySubFee.length; i++)
      assert.ok(bySubFee[i] < bySubFee[i - 1], `seed ${seed}`);
    assert.ok(
      projectEquityReturn(seed, pool, FEES.senior.max, FEES.sub.default) <
        projected,
    );
  }
});

test('fees above what equity buyers accept fail the launch test', () => {
  for (const seed of range(1, 20)) {
    const pool = fillTypical(seed, []);
    assert.ok(
      projectEquityReturn(seed, pool, FEES.senior.max, FEES.sub.max) <
        LAUNCH_HURDLE,
      `seed ${seed}`,
    );
    // The subordinated fee alone, at its highest, is already too much.
    assert.ok(
      projectEquityReturn(seed, pool, FEES.senior.default, FEES.sub.max) <
        LAUNCH_HURDLE,
      `seed ${seed}`,
    );
  }
});

test('the incentive fee starts when the equity has earned 12% a year', () => {
  let paying = 0;
  for (const seed of range(1, 30)) {
    const run = runDeal(deal(seed), QUARTERS);
    const { equityCash } = run.result!;
    let fees = 0;
    for (const record of run.quarters.slice(1)) {
      const q = record.quarter;
      fees += record.payments.incentiveFee + record.principal.incentiveFee;
      // The equity's return since launch, on the cash paid so far.
      const soFar = irr([-EQUITY, ...equityCash.slice(1, q + 1)]);
      const where = `seed ${seed}, quarter ${q}`;
      if (fees > 0) assert.ok(soFar >= 0.12 - 1e-9, where);
      else assert.ok(soFar <= 0.12 + 1e-9, where);
    }
    if (fees > 0) paying += 1;
  }
  assert.ok(paying > 0 && paying < 30);
});

/**
 * The launch test's base case, worked a second way: one bucket of par for
 * each rating in place of 50 loans. Good for pools with at most three CCC
 * loans, which the CCC limit never touches. Each quarter a loan defaults
 * with its rating's chance in a normal quarter, as in economy.ts.
 */
function baseCase(
  seed: number,
  loanIds: string[],
  seniorFee: number,
  subFee: number,
): number {
  const picked = launchMenu(seed).filter((o) => loanIds.includes(o.loan.id));
  const perQuarter = { BB: 0.0015, B: 0.0035, CCC: 0.022 };
  const buckets = (['BB', 'B', 'CCC'] as const).map((rating) => {
    const loans = picked.filter((o) => o.loan.rating === rating);
    return {
      par: loans.length * 10,
      rate: 0.04 + sum(loans.map((o) => o.loan.spread)) / loans.length,
      defaults: perQuarter[rating],
    };
  });
  let cash = 500 - sum(picked.map((o) => o.price / 10));
  let balances = [310, 60, 30, 30, 25];
  let hurdle = 45;
  const flows = [-45];
  for (let q = 1; q <= 32; q++) {
    hurdle *= 1.12 ** 0.25;
    for (const b of buckets) {
      const lost = b.par * b.defaults;
      b.par -= lost;
      cash += 0.65 * lost;
    }
    const par = sum(buckets.map((b) => b.par));
    const interest = payInterest({
      interest: sum(buckets.map((b) => (b.par * b.rate) / 4)),
      feeBase: par,
      balances,
      numerator: par + cash,
      seniorFee,
      subFee,
      hurdle,
    });
    let principal = { toEquity: 0, balances: interest.balances };
    hurdle = interest.hurdle;
    if (q <= 16) {
      // Recovered cash buys more of the same pool at par.
      for (const b of buckets) b.par *= (par + cash) / par;
    } else {
      // A sixteenth of the pool at quarter 17, an equal part each quarter.
      const repaid = par / (33 - q);
      for (const b of buckets) b.par *= 1 - 1 / (33 - q);
      const out = payPrincipal(cash + repaid, interest.balances, hurdle);
      principal = out;
      hurdle = out.hurdle;
    }
    cash = 0;
    balances = principal.balances;
    flows.push(interest.payments.toEquity + principal.toEquity);
  }
  return irr(flows);
}

test('the launch test is the base case the game describes', () => {
  for (const seed of range(1, 5)) {
    const pool = fillTypical(seed, []);
    for (const [seniorFee, subFee] of [
      [0.0015, 0.0035],
      [0.001, 0.001],
      [0.0025, 0.005],
      [FEES.senior.max, FEES.sub.max],
    ])
      assert.ok(
        near(
          projectEquityReturn(seed, pool, seniorFee, subFee),
          baseCase(seed, pool, seniorFee, subFee),
        ),
        `seed ${seed}`,
      );
  }
});

test('the projection is a plain number for any pool', () => {
  // The same pool always projects the same return.
  const pool = fillTypical(7, []);
  assert.equal(
    projectEquityReturn(7, pool, 0.0015, 0.0035),
    projectEquityReturn(7, pool, 0.0015, 0.0035),
  );
  // With no loans the notes are never paid, and the equity gets nothing.
  assert.equal(projectEquityReturn(7, [], 0.0015, 0.0035), -1);
  // Unknown loans and repeats are left out.
  assert.equal(
    projectEquityReturn(7, [...pool, pool[0], 'nope'], 0.0015, 0.0035),
    projectEquityReturn(7, pool, 0.0015, 0.0035),
  );
  for (const picked of [pool.slice(0, 1), pool.slice(0, 30)])
    assert.ok(Number.isFinite(projectEquityReturn(7, picked, 0.0015, 0.0035)));
  // Safer loans pay less: a pool of the lowest-spread loans projects less.
  const dull = launchMenu(7)
    .sort((a, b) => a.loan.spread - b.loan.spread)
    .slice(0, 50)
    .map((o) => o.loan.id);
  assert.ok(
    projectEquityReturn(7, dull, 0.0015, 0.0035) <
      projectEquityReturn(7, pool, 0.0015, 0.0035),
  );
});

test('pool checks', () => {
  for (const seed of range(1, 20)) {
    const pool = fillTypical(seed, []);
    assert.equal(pool.length, 50, `seed ${seed}`);
    assert.equal(new Set(pool).size, 50);
    assert.equal(poolError(seed, pool), null);

    const menu = launchMenu(seed);
    const picked = menu.filter((o) => pool.includes(o.loan.id));
    assert.equal(picked.length, 50);
    const lots = (rating: string) =>
      picked.filter((o) => o.loan.rating === rating).length;
    assert.deepEqual([lots('BB'), lots('B'), lots('CCC')], [10, 37, 3]);
    // CCC par stays at or under 7.5% of the pool.
    assert.ok(lots('CCC') * LOT <= CCC_LIMIT * POOL);
    for (const i of INDUSTRIES.keys())
      assert.ok(picked.filter((o) => o.loan.industry === i).length <= 7);
    assert.ok(sum(picked.map((o) => (o.price * LOT) / 100)) <= POOL);
  }

  const seed = 42;
  const pool = fillTypical(seed, []);
  assert.equal(
    poolError(seed, pool.slice(0, 49)),
    'Pick 1 more loan: a pool holds 50.',
  );
  assert.equal(
    poolError(seed, pool.slice(0, 47)),
    'Pick 3 more loans: a pool holds 50.',
  );
  assert.equal(poolError(seed, []), 'Pick 50 more loans: a pool holds 50.');
  // A repeat or an unknown loan does not count toward the 50.
  assert.equal(
    poolError(seed, [...pool.slice(0, 49), pool[0]]),
    'Pick 1 more loan: a pool holds 50.',
  );
  assert.equal(
    poolError(seed, [...pool.slice(0, 49), 'nope']),
    'Pick 1 more loan: a pool holds 50.',
  );

  // Eight loans in one industry, and at most seven in every other.
  const menu = launchMenu(seed);
  const crowded = INDUSTRIES.findIndex(
    (_, i) => menu.filter((o) => o.loan.industry === i).length >= 8,
  );
  assert.ok(crowded >= 0);
  const count = INDUSTRIES.map(() => 0);
  const lopsided: string[] = [];
  for (const { loan } of menu) {
    const most = loan.industry === crowded ? 8 : 7;
    if (lopsided.length === 50 || count[loan.industry] >= most) continue;
    // Leave room for all eight of the crowded industry.
    if (loan.industry !== crowded && lopsided.length - count[crowded] >= 42)
      continue;
    count[loan.industry] += 1;
    lopsided.push(loan.id);
  }
  assert.equal(lopsided.length, 50);
  assert.equal(count[crowded], 8);
  assert.equal(
    poolError(seed, lopsided),
    `Too many loans in ${INDUSTRIES[crowded]}: at most 7 (15% of the pool).`,
  );

  // A 51st loan costs more than the deal raises.
  const extra = menu.find(
    (o) =>
      !pool.includes(o.loan.id) &&
      menu.filter(
        (p) => pool.includes(p.loan.id) && p.loan.industry === o.loan.industry,
      ).length < 7,
  )!;
  const tooMany = [...pool, extra.loan.id];
  const cost = sum(
    menu
      .filter((o) => tooMany.includes(o.loan.id))
      .map((o) => (o.price * LOT) / 100),
  );
  assert.ok(cost > POOL);
  assert.equal(
    poolError(seed, tooMany),
    `The pool costs $${(Math.ceil(cost * 10 - 1e-6) / 10).toFixed(1)} million; the deal raises $500 million.`,
  );
});

test('fillTypical finishes a pool the player started', () => {
  const seed = 42;
  const menu = launchMenu(seed);
  // Start from the three lowest-spread loans, which it would not pick.
  const started = [...menu]
    .sort((a, b) => a.loan.spread - b.loan.spread)
    .slice(0, 3)
    .map((o) => o.loan.id);
  const pool = fillTypical(seed, started);
  assert.deepEqual(pool.slice(0, 3), started);
  assert.equal(pool.length, 50);
  assert.equal(poolError(seed, pool), null);
  // A full pool comes back as it is, and filling twice changes nothing.
  assert.deepEqual(fillTypical(seed, pool), pool);
  // Within each rating it takes the highest spread for the price: a loan
  // left out pays no more than every loan taken, unless its industry is full.
  for (const s of range(1, 20)) {
    const offers = launchMenu(s);
    const typical = fillTypical(s, []);
    const value = (o: (typeof offers)[number]) => o.loan.spread / o.price;
    const taken = offers.filter((o) => typical.includes(o.loan.id));
    const full = (industry: number) =>
      taken.filter((o) => o.loan.industry === industry).length === 7;
    for (const rating of ['BB', 'B', 'CCC']) {
      const worst = Math.min(
        ...taken.filter((o) => o.loan.rating === rating).map(value),
      );
      for (const o of offers)
        if (o.loan.rating === rating && !typical.includes(o.loan.id))
          assert.ok(
            value(o) <= worst || full(o.loan.industry),
            `seed ${s}, ${o.loan.id}`,
          );
    }
  }
});

/** How many live lots of `industry` a run holds. */
const crowd = (r: DealRun, industry: number) =>
  r.holdings.filter((h) => h.status !== 'D' && h.loan.industry === industry)
    .length;

test('trade checks', () => {
  // The first game from seed 42 on that offers, in quarter 3, a lot priced
  // at par in an industry with room for it.
  const seed = range(42, 400).find((s) => {
    const r = runDeal(deal(s), 3);
    return r.menu.some((h) => h.price === 100 && crowd(r, h.loan.industry) < 7);
  })!;
  const input = deal(seed);
  const late = runDeal(input, REINVEST_QUARTERS + 1);
  const stop =
    'Trading stops after quarter 16, when the reinvestment period ends.';
  for (const offer of late.menu)
    assert.equal(tradeError(late, buy(17, offer.loan.id)), stop);
  assert.ok(late.menu.length > 0 && late.holdings.length > 0);
  assert.equal(tradeError(late, sell(17, late.holdings[0].loan.id)), stop);
  const last = runDeal(input, REINVEST_QUARTERS);
  assert.equal(tradeError(last, sell(16, last.holdings[0].loan.id)), null);
  assert.equal(tradeError(last, sell(17, last.holdings[0].loan.id)), stop);

  const run = runDeal(input, 3);
  const held = run.holdings[0].loan.id;
  const offered = run.menu[0].loan.id;
  assert.equal(tradeError(run, buy(3, held)), 'You already hold that loan.');
  assert.equal(tradeError(run, sell(3, offered)), 'You do not hold that loan.');
  assert.equal(tradeError(run, sell(3, 'nope')), 'You do not hold that loan.');
  assert.equal(tradeError(run, sell(3, held)), null);
  assert.equal(
    tradeError(run, buy(3, 'nope')),
    'That loan is not offered this quarter.',
  );
  // A loan that comes to market next quarter is not offered yet.
  const next = universe(seed).find((loan) => loan.issued === 4)!;
  assert.equal(
    tradeError(run, buy(3, next.id)),
    'That loan is not offered this quarter.',
  );

  // With plenty of cash, any loan on the menu in a free industry can be
  // bought; with too little, none can.
  const rich: DealRun = { ...run, cash: 100 };
  const par = run.menu.find(
    (h) => h.price === 100 && crowd(run, h.loan.industry) < 7,
  )!;
  assert.equal(tradeError(rich, buy(3, par.loan.id)), null);
  assert.equal(
    tradeError({ ...run, cash: 1 }, buy(3, par.loan.id)),
    'Not enough cash: this lot costs $10.00 million and you have $1.00 million.',
  );
  // The cost is rounded up and the cash down, so the two never read alike.
  assert.equal(
    tradeError({ ...run, cash: 9.999 }, buy(3, par.loan.id)),
    'Not enough cash: this lot costs $10.00 million and you have $9.99 million.',
  );
  assert.equal(tradeError({ ...run, cash: 10 }, buy(3, par.loan.id)), null);
});

test('a defaulted loan cannot be bought', () => {
  // Find a game where a loan the deal does not hold has defaulted.
  let checked = 0;
  for (const seed of range(1, 10)) {
    const economy = drawEconomy(seed);
    const run = runDeal(deal(seed), 12);
    const mine = new Set(ids(run.holdings));
    for (const loan of universe(seed)) {
      const fate = fateOf(seed, loan, economy);
      if (fate.defaulted === null || fate.defaulted > 12 || mine.has(loan.id))
        continue;
      assert.ok(!ids(run.menu).includes(loan.id));
      assert.equal(
        tradeError({ ...run, cash: 100 }, buy(12, loan.id)),
        'That loan is not offered this quarter.',
      );
      checked += 1;
    }
  }
  assert.ok(checked > 0);
});

test('an eighth lot in one industry is refused', () => {
  const run = runDeal(deal(42), 0);
  const all = [...run.holdings, ...run.menu];
  const industry = INDUSTRIES.findIndex(
    (_, i) => all.filter((h) => h.loan.industry === i).length >= 8,
  );
  const same = all.filter((h) => h.loan.industry === industry);
  const other = all.find((h) => h.loan.industry !== industry)!;
  const eighth = same[7].loan.id;
  const crowded: DealRun = {
    ...run,
    quarter: 1,
    cash: 100,
    holdings: same.slice(0, 7),
    menu: [same[7], other],
  };
  assert.equal(
    tradeError(crowded, buy(1, eighth)),
    'That would put more than 15% of the pool in one industry.',
  );
  assert.equal(tradeError(crowded, buy(1, other.loan.id)), null);
  // Six lots leave room for a seventh.
  assert.equal(
    tradeError({ ...crowded, holdings: same.slice(0, 6) }, buy(1, eighth)),
    null,
  );
  // A defaulted loan no longer counts toward its industry.
  const oneDefaulted = same
    .slice(0, 7)
    .map((h, i): Holding => (i === 0 ? { ...h, status: 'D', price: 65 } : h));
  assert.equal(
    tradeError({ ...crowded, holdings: oneDefaulted }, buy(1, eighth)),
    null,
  );
  // Too little cash is reported before the industry limit.
  assert.match(
    tradeError({ ...crowded, cash: 0 }, buy(1, eighth))!,
    /^Not enough cash: /,
  );
});

test('a sale brings in the price and a purchase costs it', () => {
  const q = 2;
  // A loan priced under par, so its price and its par differ: the first
  // game from seed 42 on that holds one in quarter 2.
  const underPar = (h: Holding) => h.status !== 'D' && h.price < 100;
  const seed = range(42, 400).find((s) =>
    runDeal(deal(s), q).holdings.some(underPar),
  )!;
  const base = deal(seed);
  const before = runDeal(base, q);
  const sold = before.holdings.find(underPar)!;
  assert.ok(worth(sold) < sold.par);
  const trades = [sell(q, sold.loan.id)];
  const afterSale = runDeal({ ...base, trades }, q);
  assert.ok(near(afterSale.cash, before.cash + worth(sold)));
  assert.ok(!ids(afterSale.holdings).includes(sold.loan.id));
  assert.ok(ids(afterSale.menu).includes(sold.loan.id));
  assert.equal(afterSale.holdings.length, before.holdings.length - 1);

  const bought = afterSale.menu.find(
    (h) =>
      h.loan.id !== sold.loan.id &&
      tradeError(afterSale, buy(q, h.loan.id)) === null,
  )!;
  trades.push(buy(q, bought.loan.id));
  const afterBuy = runDeal({ ...base, trades }, q);
  assert.ok(near(afterBuy.cash, afterSale.cash - worth(bought)));
  assert.deepEqual(ids(afterBuy.holdings), [
    ...ids(afterSale.holdings),
    bought.loan.id,
  ]);
  assert.ok(!ids(afterBuy.menu).includes(bought.loan.id));

  // The trades change nothing already paid this quarter.
  assert.deepEqual(afterBuy.quarters[q].payments, before.quarters[q].payments);
  assert.deepEqual(afterBuy.quarters[q].tests, before.quarters[q].tests);
  assert.deepEqual(afterBuy.quarters[q].events, before.quarters[q].events);

  // Next quarter the new loan pays interest and the sold one does not.
  const traded = runDeal({ ...base, trades }, q + 1);
  const economy = drawEconomy(seed);
  const byId = new Map(universe(seed).map((loan) => [loan.id, loan]));
  const start = [
    ...afterBuy.holdings.filter((h) => h.status !== 'D').map((h) => h.loan),
    ...traded.quarters[q].autoBought.map((id) => byId.get(id)!),
  ];
  const startIds = start.map((loan) => loan.id);
  assert.ok(startIds.includes(bought.loan.id));
  assert.ok(!startIds.includes(sold.loan.id));
  assert.ok(!traded.quarters[q].autoBought.includes(sold.loan.id));
  const paying = start.filter(
    (loan) => fateOf(seed, loan, economy).defaulted !== q + 1,
  );
  assert.ok(
    near(
      traded.quarters[q + 1].payments.interest,
      sum(paying.map((loan) => (LOT * (SOFR + loan.spread)) / 4)),
    ),
  );
});

test('a refused trade is skipped', () => {
  const seed = 42;
  const base = deal(seed);
  const at3 = runDeal(base, 3);
  const junk: Trade[] = [
    buy(1, 'nope'),
    sell(1, at3.menu[0].loan.id),
    buy(2, base.loanIds[0]),
    sell(3, 'nope'),
    // Trades dated at launch or after quarter 16 are never carried out.
    sell(0, base.loanIds[0]),
    sell(17, base.loanIds[1]),
    sell(40, base.loanIds[2]),
  ];
  assert.deepEqual(
    runDeal({ ...base, trades: junk }, QUARTERS),
    runDeal(base, QUARTERS),
  );
  // A pool with unknown, repeated or not-yet-issued loans still runs.
  const late = universe(seed).find((loan) => loan.issued === 5)!;
  const odd = runDeal(
    { ...base, loanIds: ['nope', late.id, ...base.loanIds, base.loanIds[0]] },
    QUARTERS,
  );
  assert.deepEqual(odd, runDeal(base, QUARTERS));
});

test('doing nothing is the same run without trades', () => {
  const seed = 42;
  const base = deal(seed);
  const at2 = runDeal(base, 2);
  const sold = at2.holdings.find((h) => h.status !== 'D')!.loan.id;
  const afterSale = runDeal({ ...base, trades: [sell(2, sold)] }, 2);
  const bought = afterSale.menu.find(
    (h) =>
      h.loan.id !== sold && tradeError(afterSale, buy(2, h.loan.id)) === null,
  )!.loan.id;
  const played = runDeal(
    { ...base, trades: [sell(2, sold), buy(2, bought)] },
    QUARTERS,
  );
  const quiet = runDeal(base, QUARTERS);
  assert.notDeepEqual(played.quarters, quiet.quarters);

  /** Each loan's events, as "quarter:kind". */
  const history = (run: DealRun) => {
    const byLoan = new Map<string, string[]>();
    for (const record of run.quarters)
      for (const event of record.events)
        byLoan.set(event.loanId, [
          ...(byLoan.get(event.loanId) ?? []),
          `${record.quarter}:${event.kind}`,
        ]);
    return byLoan;
  };
  const playedHistory = history(played);
  const quietHistory = history(quiet);
  // The economy is the same whatever the manager does.
  played.quarters.forEach((record, q) =>
    assert.equal(record.state, quiet.quarters[q].state),
  );
  // Loans both runs held from launch have the same events throughout.
  const kept = base.loanIds.filter((id) => id !== sold);
  assert.equal(kept.length, 49);
  for (const id of kept)
    assert.deepEqual(playedHistory.get(id), quietHistory.get(id), id);
  assert.ok(kept.some((id) => quietHistory.has(id)));
  // A loan in both runs in the same quarter has the same event.
  played.quarters.forEach((record, q) => {
    const other = new Map(
      quiet.quarters[q].events.map((e) => [e.loanId, e.kind]),
    );
    for (const event of record.events)
      if (other.has(event.loanId))
        assert.equal(event.kind, other.get(event.loanId));
  });
});

test('each quarter of reinvestment follows the cash', () => {
  for (const seed of [3, 42]) {
    const input = deal(seed);
    const economy = drawEconomy(seed);
    const byId = new Map(universe(seed).map((loan) => [loan.id, loan]));
    let autoBought = 0;
    let before = runDeal(input, 0);
    for (const q of range(1, REINVEST_QUARTERS)) {
      const run = runDeal(input, q);
      const now = run.quarters[q];
      const last = run.quarters[q - 1];
      const where = `seed ${seed}, quarter ${q}`;
      assert.equal(run.state, economy.states[q]);
      assert.equal(now.state, economy.states[q]);

      // The loans held when the quarter began: last quarter's, plus what
      // the deal bought with last quarter's idle cash.
      const start = [
        ...before.holdings.map((h) => h.loan),
        ...last.autoBought.map((id) => byId.get(id)!),
      ];
      const kind = new Map(now.events.map((e) => [e.loanId, e.kind]));
      const alreadyDefaulted = new Set(
        ids(before.holdings.filter((h) => h.status === 'D')),
      );
      // Every loan held has the event its fate gives it, and no other.
      assert.equal(now.events.length, kind.size, where);
      assert.ok(
        now.events.every((e) => start.some((loan) => loan.id === e.loanId)),
        where,
      );
      const worse = { BB: 0, B: 1, CCC: 2, D: 3 };
      for (const loan of start) {
        const fate = fateOf(seed, loan, economy);
        let expected: string | undefined;
        if (alreadyDefaulted.has(loan.id))
          expected = fate.defaulted === q - 2 ? 'recovered' : undefined;
        else if (fate.defaulted === q) expected = 'default';
        else if (fate.prepaid === q) expected = 'prepaid';
        else if (loan.maturity === q) expected = 'matured';
        else if (worse[fate.status[q]] > worse[fate.status[q - 1]])
          expected = 'downgrade';
        else if (worse[fate.status[q]] < worse[fate.status[q - 1]])
          expected = 'upgrade';
        assert.equal(kind.get(loan.id), expected, `${where}, ${loan.id}`);
      }
      // Interest comes from every loan that did not default, including the
      // ones that repay this quarter. Fees are charged on the same par.
      const paying = start.filter(
        (loan) =>
          !alreadyDefaulted.has(loan.id) && kind.get(loan.id) !== 'default',
      );
      assert.ok(
        near(
          now.payments.interest,
          sum(paying.map((loan) => (LOT * (SOFR + loan.spread)) / 4)),
        ),
        where,
      );
      assert.ok(
        near(
          now.payments.seniorFee,
          (paying.length * LOT * input.seniorFee) / 4,
        ),
        where,
      );

      // Cash: repayments at par, and recoveries on loans that defaulted two
      // quarters back, at the rate of the economy when they defaulted.
      const repaid = now.events.filter(
        (e) => e.kind === 'prepaid' || e.kind === 'matured',
      );
      const recovered = now.events.filter((e) => e.kind === 'recovered');
      for (const event of recovered) {
        const fate = fateOf(seed, byId.get(event.loanId)!, economy);
        assert.equal(fate.defaulted, q - 2, where);
      }
      const recovery = q >= 2 ? LOT * RECOVERY[economy.states[q - 2]] : 0;
      assert.ok(
        near(
          run.cash,
          last.cash + repaid.length * LOT + recovered.length * recovery,
        ),
        where,
      );
      // The open quarter shows the loans and cash before the deal reinvests
      // the idle cash; the quarter's record shows them after.
      const gone = new Set([...repaid, ...recovered].map((e) => e.loanId));
      assert.deepEqual(
        ids(run.holdings),
        start.map((loan) => loan.id).filter((id) => !gone.has(id)),
        where,
      );
      const offer = new Map(run.menu.map((h) => [h.loan.id, h]));
      const spent = sum(now.autoBought.map((id) => worth(offer.get(id)!)));
      assert.ok(near(now.cash, run.cash - spent), where);
      const live = run.holdings.filter((h) => h.status !== 'D');
      assert.equal(
        now.poolPar,
        (live.length + now.autoBought.length) * LOT,
        where,
      );
      autoBought += now.autoBought.length;
      // What is left is less than a lot at par costs.
      assert.ok(now.cash < LOT, where);

      // The tests count the pool as the manager sees it.
      const pool = ocNumerator({
        performingPar: sum(live.map((h) => h.par)),
        ccc: live
          .filter((h) => h.status === 'CCC')
          .map((h) => ({ par: h.par, price: h.price })),
        defaultedRecovery: sum(
          run.holdings.filter((h) => h.status === 'D').map(worth),
        ),
        principalCash: run.cash,
      });
      assert.ok(
        near(
          now.tests[0].ratio,
          pool / (last.balances[0] + now.payments.deferred[0]),
        ),
        where,
      );

      // Statuses and prices are this quarter's.
      for (const h of [...run.holdings, ...run.menu]) {
        const fate = fateOf(seed, h.loan, economy);
        if (h.status === 'D') {
          assert.ok(fate.defaulted !== null && fate.defaulted <= q, where);
          assert.equal(
            h.price,
            RECOVERY[economy.states[fate.defaulted!]] * 100,
            where,
          );
        } else {
          assert.equal(h.status, fate.status[q], where);
          assert.equal(
            h.price,
            priceOf(h.loan, fate.status[q], economy.states[q], q),
            where,
          );
        }
      }
      before = run;
    }
    assert.ok(autoBought > 0, `seed ${seed}`);
  }
});

test('the menu offers every live loan the deal does not hold', () => {
  const seed = 7;
  const economy = drawEconomy(seed);
  for (const q of [0, 5, 16, 20]) {
    const run = runDeal(deal(seed), q);
    const held = new Set(ids(run.holdings));
    const expected = universe(seed).filter((loan) => {
      const fate = fateOf(seed, loan, economy);
      return (
        loan.issued <= q &&
        loan.maturity > q &&
        !held.has(loan.id) &&
        (fate.defaulted === null || fate.defaulted > q) &&
        (fate.prepaid === null || fate.prepaid > q)
      );
    });
    assert.deepEqual(
      ids(run.menu),
      expected.map((loan) => loan.id),
    );
    assert.ok(run.menu.every((h) => h.status !== 'D' && h.par === LOT));
  }
});

test('a default is recovered two quarters later', () => {
  let checked = 0;
  for (const seed of range(1, 5)) {
    const input = deal(seed);
    const economy = drawEconomy(seed);
    const end = runDeal(input, QUARTERS);
    for (const record of end.quarters) {
      for (const event of record.events) {
        if (event.kind !== 'default' || record.quarter > QUARTERS - 2) continue;
        const d = record.quarter;
        // The loan stays in the deal, priced at what it will recover.
        const waiting = runDeal(input, d + 1).holdings.find(
          (h) => h.loan.id === event.loanId,
        )!;
        assert.equal(waiting.status, 'D');
        assert.equal(waiting.price, RECOVERY[economy.states[d]] * 100);
        assert.ok(
          end.quarters[d + 2].events.some(
            (e) => e.loanId === event.loanId && e.kind === 'recovered',
          ),
        );
        assert.ok(!ids(runDeal(input, d + 2).holdings).includes(event.loanId));
        checked += 1;
      }
    }
  }
  assert.ok(checked > 0);
});

test('after quarter 16 principal repays the notes, then the equity', () => {
  for (const seed of [3, 42]) {
    const input = deal(seed);
    const economy = drawEconomy(seed);
    const end = runDeal(input, QUARTERS);
    for (const q of range(REINVEST_QUARTERS + 1, QUARTERS)) {
      const now = end.quarters[q];
      const last = end.quarters[q - 1];
      const where = `seed ${seed}, quarter ${q}`;
      assert.deepEqual(now.autoBought, [], where);
      assert.equal(now.cash, 0, where);

      const repaid = now.events.filter(
        (e) => e.kind === 'prepaid' || e.kind === 'matured',
      ).length;
      const recovered = now.events.filter((e) => e.kind === 'recovered').length;
      let collected =
        last.cash +
        repaid * LOT +
        recovered * LOT * RECOVERY[economy.states[q - 2]];
      if (q === QUARTERS) {
        // The loans left are sold at this quarter's prices.
        const gone = new Set(
          now.events.filter((e) => e.kind !== 'default').map((e) => e.loanId),
        );
        for (const h of runDeal(input, q - 1).holdings) {
          if (gone.has(h.loan.id)) continue;
          const fate = fateOf(seed, h.loan, economy);
          const price =
            fate.defaulted === null
              ? priceOf(h.loan, fate.status[q], economy.states[q], q)
              : RECOVERY[economy.states[fate.defaulted]] * 100;
          collected += (price * LOT) / 100;
        }
      }
      const paid =
        now.principal.toNotes +
        now.principal.toEquity +
        now.principal.incentiveFee;
      assert.ok(near(paid, collected), where);
      // Principal reaches the equity only once every note is repaid.
      if (now.principal.toEquity > 0)
        assert.deepEqual(now.balances, [0, 0, 0, 0, 0], where);

      const run = runDeal(input, q);
      assert.equal(run.cash, 0, where);
      assert.equal(
        now.poolPar,
        run.holdings.filter((h) => h.status !== 'D').length * LOT,
        where,
      );
    }
    // At the end nothing is left in the deal.
    assert.deepEqual(end.holdings, []);
    assert.equal(end.quarters[QUARTERS].poolPar, 0);
    assert.equal(end.cash, 0);
    // The notes shrink from the top: AAA is repaid before AA is touched.
    for (const record of end.quarters.slice(REINVEST_QUARTERS + 1))
      if (record.balances[1] < NOTES[1].size - 1e-9)
        assert.ok(record.balances[0] < 1e-9);
  }
});

test('a rule trades in the place of the listed trades', () => {
  const seed = 42;
  const base = deal(seed);
  const seen: number[] = [];
  const soldBy: string[][] = [];
  // Sell every loan the quarter it is downgraded.
  const rule: ManagerRule = (run) => {
    seen.push(run.quarter);
    const record = run.quarters[run.quarter];
    assert.equal(run.quarters.length, run.quarter + 1);
    assert.equal(record.quarter, run.quarter);
    assert.equal(run.done, false);
    const downgraded = record.events
      .filter((e) => e.kind === 'downgrade')
      .map((e) => e.loanId);
    for (const id of downgraded) assert.ok(ids(run.holdings).includes(id));
    soldBy.push(downgraded);
    return downgraded.map((id) => sell(run.quarter, id));
  };
  // The listed trades are not used when a rule is given.
  const ruled = runDeal(
    { ...base, rule, trades: [sell(1, base.loanIds[0])] },
    QUARTERS,
  );
  assert.deepEqual(seen, range(1, REINVEST_QUARTERS));
  assert.ok(soldBy.flat().length > 0);
  soldBy.forEach((sold, i) => {
    const q = i + 1;
    // A loan sold this quarter is not bought back with the idle cash.
    for (const id of sold)
      assert.ok(!ruled.quarters[q].autoBought.includes(id));
    if (q < REINVEST_QUARTERS)
      for (const id of sold)
        assert.ok(
          !ruled.quarters[q + 1].events.some((e) => e.loanId === id),
          `quarter ${q}`,
        );
  });
  assert.notDeepEqual(ruled.result, runDeal(base, QUARTERS).result);
  assert.deepEqual(ruled, runDeal({ ...base, rule }, QUARTERS));
});

test('idle cash never buys back what was sold that quarter', () => {
  const seed = 42;
  // Sell the whole pool in quarter 1.
  const rule: ManagerRule = (run) =>
    run.quarter === 1 ? ids(run.holdings).map((id) => sell(1, id)) : [];
  const run = runDeal(deal(seed, { rule }), 2);
  const sold = new Set(deal(seed).loanIds);
  const first = run.quarters[1];
  assert.ok(first.autoBought.length > 0);
  assert.ok(first.autoBought.every((id) => !sold.has(id)));
  // The deal holds them first, in the order bought, but for any repaid in
  // quarter 2.
  const repaid = new Set(
    run.quarters[2].events
      .filter((e) => e.kind === 'prepaid' || e.kind === 'matured')
      .map((e) => e.loanId),
  );
  const kept = first.autoBought.filter((id) => !repaid.has(id));
  assert.deepEqual(ids(run.holdings).slice(0, kept.length), kept);
  // No industry is crowded and CCC loans stay within three lots.
  const start = runDeal(deal(seed, { rule }), 1);
  assert.deepEqual(start.holdings, []);
  const boughtLots = first.autoBought.map(
    (id) => start.menu.find((h) => h.loan.id === id)!,
  );
  for (const i of INDUSTRIES.keys())
    assert.ok(boughtLots.filter((h) => h.loan.industry === i).length <= 7);
  assert.ok(boughtLots.filter((h) => h.status === 'CCC').length <= 3);
});

// The equity's decisions: call, refinance, reset.

const KINDS = ['call', 'refinance', 'reset'] as const;
const decide = (seed: number, ...actions: EquityAction[]): DealInput =>
  deal(seed, { actions });

/**
 * The first game from seed 42 on, and in it the first quarter from the end
 * of the non-call period, where `found` holds for the typical deal run to
 * that quarter.
 */
function findGame(found: (run: DealRun) => boolean) {
  for (const seed of range(42, 600))
    for (let q = NON_CALL + 1; q < QUARTERS; q++) {
      const run = runDeal(deal(seed), q);
      if (found(run)) return { seed, q, run };
    }
  throw new Error('No game found');
}

test('endOf: a call ends the deal, a reset moves its end', () => {
  assert.equal(endOf([]), 32);
  assert.equal(endOf([{ quarter: 10, kind: 'refinance' }]), 32);
  assert.equal(endOf([{ quarter: 12, kind: 'reset' }]), 44);
  assert.equal(
    endOf([
      { quarter: 12, kind: 'reset' },
      { quarter: 30, kind: 'call' },
    ]),
    30,
  );
});

test('nothing can be decided in the non-call period', () => {
  const seed = 42;
  for (let q = 0; q <= NON_CALL; q++) {
    const { options } = runDeal(deal(seed), q);
    for (const kind of KINDS)
      assert.equal(
        options![kind].refusal,
        'Not before quarter 9: the 8 quarters after launch are the non-call period.',
        `${kind} in quarter ${q}`,
      );
  }
  // A decision listed there is skipped.
  const plain = runDeal(deal(seed), QUARTERS);
  KINDS.forEach((kind, i) =>
    assert.deepEqual(
      runDeal(decide(seed, { quarter: 5 + i, kind }), QUARTERS),
      plain,
    ),
  );
});

test('a call sells every loan, repays the notes and ends the deal', () => {
  const {
    seed,
    q,
    run: before,
  } = findGame(
    (r) => r.quarter <= REINVEST_QUARTERS && r.options!.call.refusal === null,
  );
  const call = before.options!.call;
  assert.ok(call.proceeds >= call.owed);
  assert.ok(near(call.toEquity + call.incentiveFee, call.proceeds - call.owed));

  const run = runDeal(decide(seed, { quarter: q, kind: 'call' }), LONGEST);
  assert.equal(run.done, true);
  assert.equal(run.end, q);
  assert.equal(run.quarters.length, q + 1);
  assert.equal(run.options, null);
  const last = run.quarters[q];
  assert.equal(last.action, 'call');
  assert.deepEqual(last.balances, [0, 0, 0, 0, 0]);
  assert.equal(last.poolPar, 0);
  assert.equal(last.cash, 0);
  assert.ok(near(last.principal.toNotes, call.owed));
  assert.ok(near(last.principal.toEquity, call.toEquity));
  assert.ok(
    near(run.result!.equityCash[q], last.payments.toEquity + call.toEquity),
  );

  // Everything up to the decision is as in the deal left alone.
  const plain = runDeal(deal(seed), QUARTERS);
  assert.deepEqual(run.quarters.slice(0, q), plain.quarters.slice(0, q));
  assert.deepEqual(last.payments, plain.quarters[q].payments);
});

test('a call that would not repay the notes is refused', () => {
  const { seed, q, run } = findGame((r) =>
    /a call must repay them in full/.test(r.options!.call.refusal ?? ''),
  );
  const call = run.options!.call;
  assert.ok(call.proceeds < call.owed);
  assert.match(
    call.refusal!,
    /^The loans and the cash would bring in \$\d+\.\d million, less than the \$\d+\.\d million the notes are owed: a call must repay them in full\.$/,
  );
  assert.deepEqual(
    runDeal(decide(seed, { quarter: q, kind: 'call' }), QUARTERS),
    runDeal(deal(seed), QUARTERS),
  );
});

test('a refinancing reprices only the classes the market lends to for less', () => {
  const {
    seed,
    q,
    run: before,
  } = findGame((r) => r.options!.refinance.refusal === null);
  const refi = before.options!.refinance;
  const { market, balances } = before.quarters[q];
  assert.ok(refi.classes.length > 0);
  NOTES.forEach((note, i) => {
    if (refi.classes.includes(i)) {
      assert.ok(market[i] < note.spread);
      assert.equal(refi.spreads[i], market[i]);
    } else assert.equal(refi.spreads[i], note.spread);
  });
  const refinanced = sum(refi.classes.map((i) => balances[i]));
  assert.ok(near(refi.cost, REFI_COST * refinanced));
  assert.ok(
    near(
      refi.saving,
      sum(
        refi.classes.map((i) => balances[i] * (LAUNCH_SPREADS[i] - market[i])),
      ),
    ),
  );

  const actions: EquityAction[] = [{ quarter: q, kind: 'refinance' }];
  const run = runDeal(decide(seed, ...actions), q + 1);
  // The quarter of the decision still pays the old spreads.
  assert.equal(run.quarters[q].action, 'refinance');
  assert.deepEqual(run.quarters[q].spreads, [...LAUNCH_SPREADS]);
  // The next quarter pays the new spreads, and the cost.
  const next = run.quarters[q + 1];
  assert.deepEqual(next.spreads, refi.spreads);
  assert.ok(near(next.payments.expenses, refi.cost));
  NOTES.forEach((_, i) =>
    assert.ok(
      near(
        next.payments.noteInterest[i] + next.payments.deferred[i],
        (run.quarters[q].balances[i] * (SOFR + refi.spreads[i])) / 4,
      ),
    ),
  );
  assert.ok(near(paidOut(next.payments), next.payments.interest));
  assert.deepEqual(
    run.quarters.slice(0, q),
    runDeal(deal(seed), q).quarters.slice(0, q),
  );
  // From the decision on, the run says what the notes will pay.
  assert.deepEqual(before.spreads, [...LAUNCH_SPREADS]);
  assert.deepEqual(runDeal(decide(seed, ...actions), q).spreads, refi.spreads);
  // One decision a quarter.
  const after = runDeal(decide(seed, ...actions), q).options!;
  for (const kind of KINDS)
    assert.equal(
      after[kind].refusal,
      "This quarter's decision is made: the next can come next quarter.",
    );
  assert.deepEqual(
    runDeal(decide(seed, ...actions, { quarter: q, kind: 'call' }), LONGEST)
      .end,
    QUARTERS,
  );
});

test('notes are refinanced or reset only while every test passes', () => {
  const { run } = findGame((r) =>
    r.quarters[r.quarter].tests.some((t) => !t.pass),
  );
  assert.match(run.options!.refinance.refusal!, /^A coverage test failed/);
  assert.match(run.options!.reset.refusal!, /^A coverage test failed/);
});

test('a reset reprices every class and gives the deal a new reinvestment period and life', () => {
  // A reset after reinvestment has ended, so that reinvestment restarts.
  const {
    seed,
    q,
    run: before,
  } = findGame(
    (r) => r.quarter > REINVEST_QUARTERS && r.options!.reset.refusal === null,
  );
  const reset = before.options!.reset;
  assert.deepEqual(reset.spreads, before.quarters[q].market);
  assert.equal(reset.reinvestEnd, q + REINVEST_QUARTERS);
  assert.equal(reset.end, q + QUARTERS);
  assert.ok(near(reset.cost, RESET_COST * sum(before.quarters[q].balances)));

  const actions: EquityAction[] = [{ quarter: q, kind: 'reset' }];
  const run = runDeal(decide(seed, ...actions), LONGEST);
  assert.equal(run.done, true);
  assert.equal(run.end, q + QUARTERS);
  assert.equal(run.end, endOf(actions));
  assert.equal(run.reinvestEnd, q + REINVEST_QUARTERS);
  assert.equal(run.quarters.length, q + QUARTERS + 1);
  assert.equal(run.result!.equityCash.length, q + QUARTERS + 1);

  const next = run.quarters[q + 1];
  assert.deepEqual(next.spreads, reset.spreads);
  assert.ok(near(next.payments.expenses, reset.cost));
  // Reinvesting again: no principal goes out, and the idle cash buys loans
  // that came to market after quarter 16.
  for (let k = q + 1; k <= q + REINVEST_QUARTERS; k++)
    assert.deepEqual(run.quarters[k].principal, {
      toNotes: 0,
      toEquity: 0,
      incentiveFee: 0,
    });
  const issued = new Map(universe(seed).map((l) => [l.id, l.issued]));
  const bought = run.quarters
    .slice(q + 1, q + REINVEST_QUARTERS + 1)
    .flatMap((r) => r.autoBought);
  assert.ok(bought.some((id) => issued.get(id)! > REINVEST_QUARTERS));
  // A manager may trade then too.
  const during = runDeal(decide(seed, ...actions), q + 2);
  assert.equal(during.reinvestEnd, q + REINVEST_QUARTERS);
  assert.ok(
    !/^Trading stops/.test(
      tradeError(during, buy(q + 2, during.menu[0].loan.id)) ?? '',
    ),
  );

  // A new non-call period, and no second reset.
  for (const k of [q + 1, q + NON_CALL])
    for (const kind of KINDS)
      assert.equal(
        runDeal(decide(seed, ...actions), k).options![kind].refusal,
        `Not before quarter ${q + NON_CALL + 1}: the 8 quarters after the reset are the non-call period.`,
        `${kind} in quarter ${k}`,
      );
  assert.doesNotMatch(
    runDeal(decide(seed, ...actions), q + NON_CALL + 1).options!.call.refusal ??
      '',
    /non-call/,
  );
  assert.equal(
    runDeal(decide(seed, ...actions), q + NON_CALL + 1).options!.reset.refusal,
    'The deal has already been reset once.',
  );
  // A quarter already played does not change as the game moves on.
  for (const k of [q, q + 1, q + 20, LONGEST])
    assert.deepEqual(
      runDeal(decide(seed, ...actions), k).quarters,
      run.quarters.slice(0, k + 1),
    );
});

test("a call after reinvestment adds the sale to that quarter's principal", () => {
  // A quarter that already repaid notes from principal before the call.
  const {
    seed,
    q,
    run: before,
  } = findGame(
    (r) =>
      r.quarter > REINVEST_QUARTERS &&
      r.quarters[r.quarter].principal.toNotes > 0 &&
      r.options!.call.refusal === null,
  );
  const call = before.options!.call;
  const plain = before.quarters[q].principal;
  const run = runDeal(decide(seed, { quarter: q, kind: 'call' }), LONGEST);
  const last = run.quarters[q];
  assert.equal(run.end, q);
  assert.ok(near(last.principal.toNotes, plain.toNotes + call.owed));
  assert.ok(near(last.principal.toEquity, plain.toEquity + call.toEquity));
  assert.ok(
    near(last.principal.incentiveFee, plain.incentiveFee + call.incentiveFee),
  );
  assert.deepEqual(last.balances, [0, 0, 0, 0, 0]);
});

test('a reset in quarter 31 runs the deal to the longest it can go', () => {
  const { seed } = findGame(
    (r) => r.quarter === QUARTERS - 1 && r.options!.reset.refusal === null,
  );
  const run = runDeal(
    decide(seed, { quarter: QUARTERS - 1, kind: 'reset' }),
    LONGEST,
  );
  assert.equal(run.end, LONGEST);
  assert.equal(run.reinvestEnd, LONGEST - REINVEST_QUARTERS);
  assert.equal(run.quarters.length, LONGEST + 1);
  assert.equal(run.done, true);
});

test('a decision listed for the last quarter is skipped: the deal ends then', () => {
  const seed = 42;
  const plain = runDeal(deal(seed), QUARTERS);
  for (const kind of KINDS)
    assert.deepEqual(
      runDeal(decide(seed, { quarter: QUARTERS, kind }), LONGEST),
      plain,
    );
});

test('nothing is refinanced or reset once every note is repaid', () => {
  // The first game from seed 1 on whose notes are all repaid before quarter 32.
  for (const seed of range(1, 1000)) {
    const run = runDeal(deal(seed), QUARTERS - 1);
    const q = run.quarters.findIndex(
      (r) => r.quarter > NON_CALL && sum(r.balances) === 0,
    );
    if (q < 0) continue;
    const { options } = runDeal(deal(seed), q);
    assert.equal(options!.refinance.refusal, 'Every note is repaid.');
    assert.equal(
      options!.reset.refusal,
      'Every note is repaid, so there is nothing to reset.',
    );
    // The equity can still sell the loans and end the deal.
    assert.equal(options!.call.refusal, null);
    assert.ok(near(options!.call.owed, 0));
    return;
  }
  assert.fail('No game repays every note early');
});
