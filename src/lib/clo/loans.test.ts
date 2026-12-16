// Run: node --test src/lib/clo/loans.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../cases/random.ts';
import {
  INDUSTRIES,
  LONGEST,
  MARKET_SPREAD,
  PREPAY,
  QUARTERS,
  drawEconomy,
  hashSeed,
} from './economy.ts';
import type { EconomyPath, EconomyState, Rating, Status } from './economy.ts';
import { fateOf, priceOf, universe } from './loans.ts';
import type { Loan } from './loans.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const RATINGS: Rating[] = ['BB', 'B', 'CCC'];
const STATUSES: Status[] = ['BB', 'B', 'CCC', 'D'];
const STATES: EconomyState[] = ['normal', 'recession'];

const count = (loans: Loan[], rating: Rating) =>
  loans.filter((l) => l.rating === rating).length;

/** A B loan paying the normal B spread with 12 quarters left at quarter 0. */
const B_LOAN: Loan = {
  id: 'L999',
  name: 'Test Packaging',
  industry: 11,
  rating: 'B',
  spread: 0.035,
  issued: 0,
  maturity: 12,
};

test('universe has the stated mix', () => {
  for (const seed of [1, 2, 20261215]) {
    const loans = universe(seed);
    // 8 a quarter through quarter 47, the last a reset deal reinvests in.
    assert.equal(loans.length, 90 + 47 * 8);
    assert.deepEqual(universe(seed), loans);

    const atLaunch = loans.filter((l) => l.issued === 0);
    assert.equal(atLaunch.length, 90);
    assert.deepEqual(
      RATINGS.map((r) => count(atLaunch, r)),
      [25, 55, 10],
    );
    for (const l of atLaunch)
      assert.ok(l.maturity >= 12 && l.maturity <= 28, `${l.id} maturity`);

    for (let q = 1; q <= 47; q++) {
      const issued = loans.filter((l) => l.issued === q);
      assert.deepEqual(
        RATINGS.map((r) => count(issued, r)),
        [2, 5, 1],
        `quarter ${q}`,
      );
      for (const l of issued)
        assert.ok(l.maturity >= q + 20 && l.maturity <= q + 28, `${l.id}`);
    }

    // Ids run L000, L001, ... in order of issue.
    loans.forEach((l, i) =>
      assert.equal(l.id, `L${String(i).padStart(3, '0')}`),
    );
    for (let i = 1; i < loans.length; i++)
      assert.ok(loans[i].issued >= loans[i - 1].issued);

    assert.equal(new Set(loans.map((l) => l.name)).size, loans.length);
    // The invented first word alone tells two companies apart.
    const prefixes = loans.map((l) => l.name.split(' ')[0]);
    assert.equal(new Set(prefixes).size, loans.length);
    for (const l of loans) {
      assert.match(l.name, /^[A-Z][a-z]+ [A-Z][A-Za-z ]+$/);
      // The rest of the name says the industry: "Foods" for food and beverage.
      const said = l.name.split(' ')[1].toLowerCase();
      const industry = INDUSTRIES[l.industry].split(' ')[0].toLowerCase();
      assert.ok(said.startsWith(industry), `${l.name} in ${industry}`);
    }

    for (const l of loans) {
      assert.ok(Number.isInteger(l.industry));
      assert.ok(l.industry >= 0 && l.industry < INDUSTRIES.length);
      assert.ok(Number.isInteger(l.maturity));
      const jitter = l.spread - MARKET_SPREAD.normal[l.rating];
      assert.ok(jitter >= -0.0025 - 1e-9 && jitter <= 0.0075 + 1e-9, l.id);
      const steps = l.spread / 0.0005;
      assert.ok(near(steps, Math.round(steps)), `${l.id} spread ${l.spread}`);
    }
    assert.equal(new Set(loans.map((l) => l.industry)).size, 12);
  }
  assert.notDeepEqual(universe(1), universe(2));
});

test('company names draw from their own random stream', () => {
  // The loan terms use the 'universe' stream from its first number: the
  // name shuffle takes none of it, so barring one more word later cannot
  // move any loan's industry, spread or maturity.
  for (const seed of [1, 2, 20261215]) {
    const rand = mulberry32(hashSeed(seed, 'universe'));
    const pick = (n: number) => Math.floor(rand() * n);
    const first = universe(seed)[0];
    assert.equal(first.industry, pick(INDUSTRIES.length));
    const spread = MARKET_SPREAD.normal.BB + (pick(21) - 5) * 0.0005;
    assert.ok(near(first.spread, spread), `seed ${seed}: ${first.spread}`);
    assert.equal(first.maturity, 12 + pick(17));
  }
});

test('no company takes the name of a real business we know of', () => {
  // First words the name lists could form that match a real business.
  const barred = [
    'Bramblecrest',
    'Bramblewood',
    'Brindlewood',
    'Embercombe',
    'Embergate',
    'Emberwood',
    'Herongate',
    'Heronwood',
    'Larchwood',
    'Sorrelridge',
    'Tallowmere',
  ];
  for (let seed = 1; seed <= 40; seed++)
    for (const loan of universe(seed))
      assert.ok(
        !barred.includes(loan.name.split(' ')[0]),
        `${loan.name} in game ${seed}`,
      );
});

test('fates do not depend on the pool', () => {
  const seed = 42;
  const economy = drawEconomy(seed);
  const loans = universe(seed);
  const forward = loans.map((l) => fateOf(seed, l, economy));
  // Asked again, alone, in another order, or for a copy: the same fate.
  const backward = [...loans].reverse().map((l) => fateOf(seed, l, economy));
  loans.forEach((l, i) => {
    assert.deepEqual(fateOf(seed, l, economy), forward[i]);
    assert.deepEqual(backward[loans.length - 1 - i], forward[i]);
    assert.deepEqual(fateOf(seed, { ...l }, economy), forward[i]);
  });
  // Different loans, and the same loan in another game, fare differently.
  const lines = new Set(forward.map((f) => JSON.stringify(f)));
  assert.ok(lines.size > 100);
  assert.ok(
    loans.some(
      (l, i) =>
        JSON.stringify(fateOf(seed + 1, l, economy)) !==
        JSON.stringify(forward[i]),
    ),
  );
});

test('a fate holds one status per quarter and ends once', () => {
  let defaults = 0;
  let prepaid = 0;
  let matured = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const economy = drawEconomy(seed, LONGEST);
    for (const loan of universe(seed)) {
      const fate = fateOf(seed, loan, economy);
      const { status } = fate;
      assert.equal(status.length, LONGEST + 1);
      for (let q = 0; q <= loan.issued; q++)
        assert.equal(status[q], loan.rating);

      // A loan ends by default, by early repayment or at maturity.
      assert.ok(fate.defaulted === null || fate.prepaid === null);
      const end = fate.defaulted ?? fate.prepaid ?? loan.maturity;
      assert.ok(end > loan.issued && end <= loan.maturity, loan.id);
      if (fate.prepaid !== null) assert.ok(fate.prepaid < loan.maturity);

      assert.equal(status.includes('D'), fate.defaulted !== null);
      if (fate.defaulted !== null) {
        assert.equal(status[fate.defaulted], 'D');
        assert.notEqual(status[fate.defaulted - 1], 'D');
      }
      // A rating moves at most one step a quarter until the loan ends.
      for (let q = loan.issued + 1; q <= Math.min(end, LONGEST); q++) {
        const from = STATUSES.indexOf(status[q - 1]);
        const to = STATUSES.indexOf(status[q]);
        assert.ok(to === 3 || Math.abs(to - from) <= 1, `${loan.id} at ${q}`);
      }
      // After the end the last status repeats.
      for (let q = end + 1; q <= LONGEST; q++)
        assert.equal(status[q], status[end]);

      if (fate.defaulted !== null) defaults++;
      else if (fate.prepaid !== null) prepaid++;
      else matured++;
    }
  }
  assert.ok(defaults > 0 && prepaid > 0 && matured > 0);
});

test('loans repay early at the stated odds', () => {
  const atRisk: Record<EconomyState, number> = { normal: 0, recession: 0 };
  const repaid: Record<EconomyState, number> = { normal: 0, recession: 0 };
  for (let seed = 1; seed <= 150; seed++) {
    const economy = drawEconomy(seed);
    for (const loan of universe(seed)) {
      const fate = fateOf(seed, loan, economy);
      const last = Math.min(
        fate.prepaid ?? Infinity,
        (fate.defaulted ?? Infinity) - 1,
        loan.maturity - 1,
        QUARTERS,
      );
      for (let q = loan.issued + 1; q <= last; q++) {
        atRisk[economy.states[q]]++;
        if (fate.prepaid === q) repaid[economy.states[q]]++;
      }
    }
  }
  for (const state of STATES) {
    const rate = repaid[state] / atRisk[state];
    assert.ok(atRisk[state] > 20000, `${state}: ${atRisk[state]} quarters`);
    assert.ok(Math.abs(rate - PREPAY[state]) < 0.004, `${state}: ${rate}`);
  }
});

test('more loans default in a game with a recession', () => {
  const share = { calm: { n: 0, d: 0 }, rough: { n: 0, d: 0 } };
  for (let seed = 1; seed <= 150; seed++) {
    const economy = drawEconomy(seed);
    const recessionQuarters = economy.states.filter(
      (s) => s === 'recession',
    ).length;
    if (recessionQuarters > 0 && recessionQuarters < 6) continue;
    const bucket = recessionQuarters === 0 ? share.calm : share.rough;
    for (const loan of universe(seed)) {
      if (loan.issued !== 0) continue;
      bucket.n++;
      if (fateOf(seed, loan, economy).defaulted !== null) bucket.d++;
    }
  }
  assert.ok(share.calm.n > 1000 && share.rough.n > 1000);
  assert.ok(
    share.rough.d / share.rough.n > 1.3 * (share.calm.d / share.calm.n),
  );
});

test('a recession is harder on loans in the industries it hits', () => {
  // A made-up path: one long recession that hits industries 0, 1 and 2.
  const economy: EconomyPath = {
    states: ['normal', ...Array<EconomyState>(QUARTERS).fill('recession')],
    hit: [[], ...Array.from({ length: QUARTERS }, () => [0, 1, 2])],
  };
  const hit = { n: 0, d: 0 };
  const spared = { n: 0, d: 0 };
  for (let seed = 1; seed <= 60; seed++)
    for (const loan of universe(seed)) {
      if (loan.issued !== 0) continue;
      const bucket = loan.industry <= 2 ? hit : spared;
      bucket.n++;
      if (fateOf(seed, loan, economy).defaulted !== null) bucket.d++;
    }
  assert.ok(hit.n > 1000 && spared.n > 1000);
  assert.ok(
    hit.d / hit.n > 1.3 * (spared.d / spared.n),
    `${hit.d / hit.n} against ${spared.d / spared.n}`,
  );
});

test('prices', () => {
  // Paying the market spread for its rating, a loan is worth par.
  assert.equal(priceOf(B_LOAN, 'B', 'normal', 0), 100);
  // Downgraded to CCC it pays 2.5% a year too little, for three years.
  assert.ok(near(priceOf(B_LOAN, 'CCC', 'normal', 0), 92.5));
  assert.ok(priceOf(B_LOAN, 'CCC', 'recession', 0) < 92.5);
  // In a recession the market wants more even with no downgrade.
  assert.ok(priceOf(B_LOAN, 'B', 'recession', 0) < 100);
  // A defaulted loan is worth what it is expected to recover.
  assert.ok(near(priceOf(B_LOAN, 'D', 'normal', 0), 65));
  assert.ok(near(priceOf(B_LOAN, 'D', 'recession', 0), 45));
});

test('a loan paying more than the market wants never trades above 100', () => {
  const rich: Loan = { ...B_LOAN, spread: 0.0475 };
  assert.equal(priceOf(rich, 'B', 'normal', 0), 100);
  assert.equal(priceOf(rich, 'BB', 'normal', 0), 100);
  assert.equal(priceOf(B_LOAN, 'BB', 'normal', 0), 100);
});

test('the discount counts at most three years, and shrinks to maturity', () => {
  const long: Loan = { ...B_LOAN, maturity: 28 };
  assert.ok(near(priceOf(long, 'CCC', 'normal', 0), 92.5));
  assert.ok(near(priceOf(long, 'CCC', 'normal', 16), 92.5));
  // Two years left: 100 - 2.5 x 2.
  assert.ok(near(priceOf(long, 'CCC', 'normal', 20), 95));
  assert.ok(near(priceOf(long, 'CCC', 'normal', 27), 99.375));
  assert.equal(priceOf(long, 'CCC', 'normal', 28), 100);
  assert.equal(priceOf(long, 'CCC', 'normal', 30), 100);
  assert.equal(priceOf({ ...long, spread: 0.09 }, 'CCC', 'normal', 30), 100);
});

test('a price is never below 30 or above 100', () => {
  const worthless: Loan = { ...B_LOAN, spread: -0.5 };
  assert.equal(priceOf(worthless, 'CCC', 'recession', 0), 30);
  for (const loan of universe(3))
    for (const status of STATUSES)
      for (const state of STATES)
        for (let q = loan.issued; q <= QUARTERS; q++) {
          const price = priceOf(loan, status, state, q);
          assert.ok(price >= 30 && price <= 100, `${loan.id} ${price}`);
        }
});
