// Run: node --test src/lib/clo/managers.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CCC_LIMIT, FEES, LOT, POOL } from './deal.ts';
import { QUARTERS, REINVEST_QUARTERS, drawEconomy } from './economy.ts';
import type { Rating, Status } from './economy.ts';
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
  tradeError,
} from './simulate.ts';
import type { DealRun, Holding, Trade } from './simulate.ts';

/** The whole numbers from `from` to `to`, both included. */
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

const IDS = ['cautious', 'typical', 'bargain', 'fee-heavy', 'quick-seller'];
/** The deals whose manager trades by a rule. */
const RULED = ['cautious', 'bargain', 'quick-seller'];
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

/** What a lot costs to buy, or brings in when sold. */
const worth = (h: Holding) => (h.price * h.par) / 100;
const idsOf = (held: Holding[]) => held.map((h) => h.loan.id);
const lotsHeld = (held: Holding[], status: Status) =>
  held.filter((h) => h.status === status).length;
const buyOf = (quarter: number, h: Holding): Trade => ({
  quarter,
  side: 'buy',
  loanId: h.loan.id,
});
/** Each lot pays no more for its price than the one before it. */
function assertBestFirst(bought: Holding[], where: string) {
  const perPriceNow = (h: Holding) => h.loan.spread / h.price;
  for (let i = 1; i < bought.length; i++)
    assert.ok(perPriceNow(bought[i]) <= perPriceNow(bought[i - 1]), where);
}

/** One call of a rule: the run it was shown and the trades it answered. */
interface Call {
  shown: DealRun;
  trades: Trade[];
}
/**
 * The lots a rule sold and bought in one call, as the run it was shown
 * lists them: sales among the holdings, purchases on the menu.
 */
function dealt({ shown, trades }: Call) {
  const lot = (from: Holding[], t: Trade) => {
    const found = from.find((h) => h.loan.id === t.loanId);
    assert.ok(found, `${t.side} ${t.loanId}, quarter ${shown.quarter}`);
    return found;
  };
  return {
    sold: trades
      .filter((t) => t.side === 'sell')
      .map((t) => lot(shown.holdings, t)),
    bought: trades
      .filter((t) => t.side === 'buy')
      .map((t) => lot(shown.menu, t)),
  };
}
/**
 * The deal as it stands once a call's trades are made, before the idle
 * cash is spent: the run the rule was shown, less what it sold, plus what
 * it bought.
 */
function afterTrades(call: Call): DealRun {
  const { shown } = call;
  const { sold, bought } = dealt(call);
  return {
    ...shown,
    holdings: [...shown.holdings.filter((h) => !sold.includes(h)), ...bought],
    menu: shown.menu.filter((h) => !bought.includes(h)),
    cash: shown.cash + sum(sold.map(worth)) - sum(bought.map(worth)),
  };
}
/**
 * The loans a deal holds at the close of a quarter of reinvestment, with
 * their status in that quarter: after its rule has traded and after the
 * idle cash has been spent.
 */
function closeOf(seed: number, d: ReadyMade, quarter: number): Holding[] {
  const open = runDeal({ ...d.input, seed }, quarter);
  const auto = open.quarters[quarter].autoBought;
  return [
    ...open.holdings,
    ...open.menu.filter((h) => auto.includes(h.loan.id)),
  ];
}

/**
 * Run a ready-made deal with a rule to the end. Each call of the rule is
 * noted: the run it was shown, copied before the call, and its answer. The
 * rule must leave the run it is shown as it found it.
 */
function watch(seed: number, d: ReadyMade) {
  const rule = d.input.rule!;
  const calls: Call[] = [];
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
    // The typical and the fee-heavy deal make no trades of their own.
    assert.deepEqual(
      deals.filter((d) => d.input.rule).map((d) => d.id),
      RULED,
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

test("a rule's trades are all carried out, sales first", () => {
  for (const seed of range(1, 5))
    for (const id of RULED) {
      const d = dealOf(seed, id);
      const { calls } = watch(seed, d);
      assert.deepEqual(
        calls.map((c) => c.shown.quarter),
        range(1, REINVEST_QUARTERS),
      );
      for (const call of calls) {
        const { shown, trades } = call;
        const where = `${id}, seed ${seed}, quarter ${shown.quarter}`;
        const { sold, bought } = dealt(call);
        assert.deepEqual(
          trades.map((t) => t.side),
          [...sold.map(() => 'sell'), ...bought.map(() => 'buy')],
          where,
        );
        // The deal after the trades, before the idle cash is spent: nothing
        // was refused, and the cash is what the trades left.
        const open = runDeal({ ...d.input, seed }, shown.quarter);
        const expected = afterTrades(call);
        assert.deepEqual(idsOf(open.holdings), idsOf(expected.holdings));
        assert.ok(Math.abs(open.cash - expected.cash) < 1e-9, where);
      }
    }
});

test('the quick seller sells every loan in the quarter it is downgraded', () => {
  let sales = 0;
  for (const seed of range(1, 5)) {
    const quickSeller = dealOf(seed, 'quick-seller');
    const { run, calls } = watch(seed, quickSeller);
    for (const call of calls) {
      const { sold, bought } = dealt(call);
      assert.deepEqual(idsOf(sold).sort(), downgraded(call.shown).sort());
      sales += sold.length;
      // It buys nothing itself: the idle cash is spent the typical way,
      // and never on a loan sold in the same quarter.
      assert.deepEqual(bought, []);
      const { autoBought } = run.quarters[call.shown.quarter];
      for (const id of idsOf(sold)) assert.ok(!autoBought.includes(id));
    }
  }
  assert.ok(sales > 0);
});

test('the cautious manager sells a loan in the quarter it falls to CCC', () => {
  let sales = 0;
  let kept = 0;
  for (const seed of range(1, 5)) {
    const { calls } = watch(seed, dealOf(seed, 'cautious'));
    for (const call of calls) {
      const { shown } = call;
      const fallen = downgraded(shown).filter(
        (id) => shown.holdings.find((h) => h.loan.id === id)!.status === 'CCC',
      );
      assert.deepEqual(idsOf(dealt(call).sold).sort(), fallen.sort());
      sales += fallen.length;
      // A loan downgraded from BB to B stays.
      kept += downgraded(shown).length - fallen.length;
    }
  }
  assert.ok(sales > 0);
  assert.ok(kept > 0);
});

test('the cautious manager reinvests in BB loans, then B loans, never CCC', () => {
  const boughtOf = { BB: 0, B: 0 };
  for (const seed of range(1, 20)) {
    const cautious = dealOf(seed, 'cautious');
    const { calls } = watch(seed, cautious);
    for (const call of calls) {
      const quarter = call.shown.quarter;
      const where = `seed ${seed}, quarter ${quarter}`;
      const { bought } = dealt(call);
      // Every BB lot comes before every B lot, and there is no CCC lot.
      const bb = bought.filter((h) => h.status === 'BB');
      const b = bought.filter((h) => h.status === 'B');
      assert.deepEqual(idsOf(bought), idsOf([...bb, ...b]), where);
      assertBestFirst(bb, where);
      assertBestFirst(b, where);
      boughtOf.BB += bb.length;
      boughtOf.B += b.length;
      // It spends all it can: the deal would refuse any BB or B lot more.
      const open = afterTrades(call);
      for (const h of open.menu)
        if (h.status === 'BB' || h.status === 'B')
          assert.notEqual(tradeError(open, buyOf(quarter, h)), null, where);
    }
    // When reinvestment ends it holds more BB lots than the typical deal
    // and no more CCC lots. It can hold a CCC lot: one that the idle cash
    // bought the typical way with what the manager could not spend.
    const [mine, typical] = [cautious, dealOf(seed, 'typical')].map((d) =>
      closeOf(seed, d, REINVEST_QUARTERS),
    );
    assert.ok(lotsHeld(mine, 'BB') > lotsHeld(typical, 'BB'), `seed ${seed}`);
    assert.ok(
      lotsHeld(mine, 'CCC') <= lotsHeld(typical, 'CCC'),
      `seed ${seed}`,
    );
  }
  assert.ok(boughtOf.BB > 0 && boughtOf.B > 0);
});

test('the bargain manager reinvests in the highest-paying loans, CCC up to seven lots', () => {
  let cccBought = 0;
  let moreCcc = 0;
  for (const seed of range(1, 20)) {
    const bargain = dealOf(seed, 'bargain');
    const { run, calls } = watch(seed, bargain);
    for (const call of calls) {
      const quarter = call.shown.quarter;
      const where = `seed ${seed}, quarter ${quarter}`;
      const { sold, bought } = dealt(call);
      assert.deepEqual(sold, []);
      assertBestFirst(bought, where);
      // It buys a CCC lot only while it holds fewer than seven.
      const held = lotsHeld(call.shown.holdings, 'CCC');
      const added = lotsHeld(bought, 'CCC');
      cccBought += added;
      assert.ok(added === 0 || held + added <= 7, where);
      // Its leftover cash buys nothing more the typical way either.
      assert.deepEqual(run.quarters[quarter].autoBought, [], where);
      // It spends all it can: the deal would refuse any lot more, unless it
      // is a CCC lot and the deal holds seven or more.
      const open = afterTrades(call);
      const full = lotsHeld(open.holdings, 'CCC') >= 7;
      for (const h of open.menu)
        if (!(h.status === 'CCC' && full))
          assert.notEqual(tradeError(open, buyOf(quarter, h)), null, where);
    }
    const [mine, typical] = [bargain, dealOf(seed, 'typical')].map((d) =>
      closeOf(seed, d, REINVEST_QUARTERS),
    );
    if (lotsHeld(mine, 'CCC') > lotsHeld(typical, 'CCC')) moreCcc += 1;
  }
  assert.ok(cccBought > 0);
  // When reinvestment ends it holds more CCC lots than the typical deal in
  // most games: 20 of these 20 as measured, and 18 are asked for. It can
  // hold more than seven, because loans it holds are downgraded to CCC.
  assert.ok(moreCcc >= 18, `${moreCcc} of 20`);
});

/** A made-up lot of a made-up loan, for a hand-built run. */
const lot = (
  id: string,
  status: Status,
  industry: number,
  price = 100,
): Holding => ({
  loan: {
    id,
    name: id,
    industry,
    rating: status === 'D' ? 'B' : status,
    spread: 0.03,
    issued: 0,
    maturity: 28,
  },
  status,
  price,
  par: LOT,
});
/**
 * A run in quarter 1 with these holdings, menu and cash, in which the
 * loans named in `fallen` were downgraded this quarter.
 */
function runWith(
  holdings: Holding[],
  menu: Holding[],
  cash: number,
  fallen: string[] = [],
): DealRun {
  const real = runDeal({ ...dealOf(1, 'typical').input, seed: 1 }, 1);
  const events = fallen.map((loanId) => ({
    loanId,
    kind: 'downgrade' as const,
  }));
  return {
    ...real,
    holdings,
    menu,
    cash,
    quarters: [real.quarters[0], { ...real.quarters[1], events }],
  };
}
const tradesOf = (id: string, run: DealRun) =>
  dealOf(1, id).input.rule!(run).map((t) => `${t.side} ${t.loanId}`);

test('a rule buys what the deal would accept: hand-built cases', () => {
  // Six BB lots fill most of industry 0.
  const six = range(1, 6).map((n) => lot(`H${n}`, 'BB', 0));
  const wanted = lot('M1', 'BB', 0);
  const cheapCcc = lot('M2', 'CCC', 3, 70);

  // A sale frees a place in its industry, and its money is spent in the
  // same quarter: $9.5M from the sale and $0.5M of cash buy one $10M lot.
  const sale = runWith(
    [...six, lot('H7', 'CCC', 0, 95)],
    [wanted, cheapCcc],
    0.5,
    ['H7'],
  );
  assert.deepEqual(tradesOf('cautious', sale), ['sell H7', 'buy M1']);
  // Without the sale the industry is full and the cash too little.
  const noSale = runWith([...six, lot('H7', 'B', 0, 95)], [wanted], 0.5);
  assert.deepEqual(tradesOf('cautious', noSale), []);
  assert.notEqual(tradeError(noSale, buyOf(1, wanted)), null);

  // A defaulted loan takes no place in its industry.
  const defaulted = runWith([...six, lot('H7', 'D', 0, 65)], [wanted], 10);
  assert.equal(tradeError(defaulted, buyOf(1, wanted)), null);
  assert.deepEqual(tradesOf('cautious', defaulted), ['buy M1']);
  assert.deepEqual(tradesOf('bargain', defaulted), ['buy M1']);

  // Cash a hair short of the price counts as enough, as it does for the
  // deal, and cash a cent short does not.
  const hair = runWith(six, [wanted], 10 - 1e-12);
  assert.equal(tradeError(hair, buyOf(1, wanted)), null);
  assert.deepEqual(tradesOf('bargain', hair), ['buy M1']);
  assert.deepEqual(tradesOf('bargain', runWith(six, [wanted], 9.99)), []);

  // The cautious manager leaves a CCC loan it could pay for; the bargain
  // manager takes it, unless the deal already holds seven CCC lots.
  const rich = runWith(six, [cheapCcc], 10);
  assert.deepEqual(tradesOf('cautious', rich), []);
  assert.deepEqual(tradesOf('bargain', rich), ['buy M2']);
  const seven = range(1, 7).map((n) => lot(`C${n}`, 'CCC', n));
  assert.deepEqual(tradesOf('bargain', runWith(seven, [cheapCcc], 10)), []);
  assert.deepEqual(
    tradesOf('bargain', runWith(seven.slice(1), [cheapCcc], 10)),
    ['buy M2'],
  );

  // The quick seller sells what was downgraded and buys nothing.
  assert.deepEqual(tradesOf('quick-seller', sale), ['sell H7']);
});

test('a rule leaves the run it is shown unchanged', () => {
  for (const seed of range(1, 5))
    for (const id of RULED) {
      // `watch` compares the run with a copy made before each call.
      const { calls } = watch(seed, dealOf(seed, id));
      assert.equal(calls.length, REINVEST_QUARTERS);
      assert.ok(
        calls.some((c) => c.trades.length > 0),
        `${id}, seed ${seed}`,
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
