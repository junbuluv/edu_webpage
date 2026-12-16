// Run: node --test src/lib/clo/save.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEES, NON_CALL } from './deal.ts';
import { INDUSTRIES, QUARTERS, REINVEST_QUARTERS } from './economy.ts';
import { universe } from './loans.ts';
import { readyMade } from './managers.ts';
import {
  LAUNCH_HURDLE,
  fillTypical,
  poolError,
  projectEquityReturn,
  runDeal,
} from './simulate.ts';
import type { EquityAction, Trade } from './simulate.ts';
import {
  INVESTOR_KEY,
  MANAGER_KEY,
  MAX_TRADES,
  newSeed,
  parseInvestorSave,
  parseManagerSave,
} from './save.ts';
import type { InvestorSave, ManagerSave } from './save.ts';

const SEED = 42;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** The largest seed: `hashSeed` keeps only 32 bits. */
const MAX_SEED = 2 ** 32 - 1;
const loans = universe(SEED);
/** The loans on a game's menu at launch. */
const launchLoans = (seed: number) =>
  universe(seed).filter((loan) => loan.issued === 0);
const menu = launchLoans(SEED);
/**
 * The first game from SEED on whose launch menu offers eight loans of one
 * industry, so that a pool can hold one more than the limit.
 */
const CROWD_SEED = Array.from({ length: 1000 }, (_, i) => SEED + i).find(
  (seed) => {
    const offered = launchLoans(seed);
    return INDUSTRIES.some(
      (_, i) => offered.filter((loan) => loan.industry === i).length >= 8,
    );
  },
)!;
const pool = fillTypical(SEED, []);
/** A loan that came to market in quarter 3, so no starting pool holds it. */
const later = loans.find((loan) => loan.issued === 3)!.id;

/** A game in its fifth quarter: a sale in quarter 2 and a purchase now. */
const good: ManagerSave = {
  v: 1,
  seed: SEED,
  loanIds: pool,
  seniorFee: FEES.senior.default,
  subFee: FEES.sub.default,
  launched: true,
  quarter: 5,
  trades: [
    { quarter: 2, side: 'sell', loanId: pool[0] },
    { quarter: 5, side: 'buy', loanId: later },
  ],
};
/** The same deal at its launch, before any quarter or trade. */
const atLaunch: ManagerSave = { ...good, quarter: 0, trades: [] };
/** The same pool and fees before the launch. */
const building: ManagerSave = { ...atLaunch, launched: false };
/** A game just begun, with nothing picked: valid whatever the seed. */
const fresh = (seed: unknown) => ({ ...building, seed, loanIds: [] });
/** An investor seven quarters into holding the third ready-made CLO. */
const invested: InvestorSave = {
  v: 2,
  seed: SEED,
  pick: 2,
  quarter: 7,
  actions: [],
};

/**
 * Fifty launch loans with eight in one industry, one more than a pool may
 * hold, and at most seven in every other.
 */
function crowdedPool(): string[] {
  const menu = launchLoans(CROWD_SEED);
  const offered = INDUSTRIES.map(
    (_, i) => menu.filter((loan) => loan.industry === i).length,
  );
  const busiest = offered.indexOf(Math.max(...offered));
  // The busiest industry's loans first, so that eight of them get in.
  const ordered = [
    ...menu.filter((loan) => loan.industry === busiest),
    ...menu.filter((loan) => loan.industry !== busiest),
  ];
  const lots = INDUSTRIES.map(() => 0);
  const picked: string[] = [];
  for (const loan of ordered) {
    const most = loan.industry === busiest ? 8 : 7;
    if (picked.length === 50 || lots[loan.industry] >= most) continue;
    lots[loan.industry] += 1;
    picked.push(loan.id);
  }
  return picked;
}

test('the two games save under their own keys', () => {
  assert.equal(MANAGER_KEY, 'edu_web:lab_clo_manager');
  assert.equal(INVESTOR_KEY, 'edu_web:lab_clo_investor');
});

test('a valid manager save round-trips', () => {
  // The fixture is a pool that can launch, at fees equity buyers accept.
  assert.equal(pool.length, 50);
  assert.equal(poolError(SEED, pool), null);
  assert.ok(
    projectEquityReturn(SEED, pool, good.seniorFee, good.subFee) >=
      LAUNCH_HURDLE,
  );

  assert.deepEqual(parseManagerSave(good), good);
  // As a page reads it back from localStorage.
  assert.deepEqual(parseManagerSave(JSON.parse(JSON.stringify(good))), good);
  assert.deepEqual(parseManagerSave(atLaunch), atLaunch);
  assert.deepEqual(parseManagerSave(building), building);

  // The loans and the trades keep their order, which the replay depends on.
  const backwards = { ...building, loanIds: [...pool].reverse() };
  assert.deepEqual(parseManagerSave(backwards), backwards);
  const swapped = { ...good, trades: [...good.trades].reverse() };
  assert.deepEqual(parseManagerSave(swapped), swapped);
});

test('a parsed save replays the same game', () => {
  const parsed = parseManagerSave(JSON.parse(JSON.stringify(good)))!;
  assert.deepEqual(
    runDeal(parsed, parsed.quarter),
    runDeal(good, good.quarter),
  );
});

test('a parsed save holds nothing but the game', () => {
  const padded = {
    ...good,
    note: 'x',
    trades: good.trades.map((t) => ({ ...t, note: 'x' })),
  };
  assert.deepEqual(parseManagerSave(padded), good);
  assert.deepEqual(parseInvestorSave({ ...invested, note: 'x' }), invested);
});

test('a pool still being built holds any 0 to 50 launch loans', () => {
  for (const n of [0, 1, 49, 50]) {
    const save = { ...building, loanIds: pool.slice(0, n) };
    assert.deepEqual(parseManagerSave(save), save, `${n} loans`);
  }
  // It need not be able to launch yet.
  const crowded = { ...building, seed: CROWD_SEED, loanIds: crowdedPool() };
  assert.deepEqual(parseManagerSave(crowded), crowded);
  // The fees may be anywhere in their ranges, the ends included.
  for (const seniorFee of [FEES.senior.min, FEES.senior.max])
    for (const subFee of [FEES.sub.min, FEES.sub.max]) {
      const save = { ...building, seniorFee, subFee };
      assert.deepEqual(parseManagerSave(save), save);
    }
});

test('manager saves that are rejected', () => {
  /** `good` with its first trade changed. */
  const trade = (over: Record<string, unknown>) => ({
    ...good,
    trades: [{ ...good.trades[0], ...over }, good.trades[1]],
  });
  /** A launch loan the typical pool left out. */
  const spare = menu.find((loan) => !pool.includes(loan.id))!.id;
  const { v: _v, ...noVersion } = good;
  const { launched: _launched, ...noLaunched } = good;
  const { trades: _trades, ...noTrades } = atLaunch;
  const { loanIds: _loanIds, ...noLoans } = building;
  const { seniorFee: _seniorFee, ...noSeniorFee } = building;

  // Each differs from a save that parses in the one way its label names.
  const bad: [why: string, raw: unknown][] = [
    ['null', null],
    ['undefined', undefined],
    ['text', 'text'],
    ['a number', 42],
    ['true', true],
    ['an empty array', []],
    ['an array holding a save', [good]],
    ['an empty object', {}],
    ['a save still written as text', JSON.stringify(good)],

    ['v: 2', { ...good, v: 2 }],
    ['v: "1"', { ...good, v: '1' }],
    ['v: missing', noVersion],

    ['seed: negative', fresh(-1)],
    ['seed: a fraction', fresh(1.5)],
    ['seed: 2^32', fresh(MAX_SEED + 1)],
    ['seed: NaN', fresh(NaN)],
    ['seed: Infinity', fresh(Infinity)],
    ['seed: text', fresh('42')],
    ['seed: null', fresh(null)],
    ['seed: missing', fresh(undefined)],

    ['loans: text', { ...building, loanIds: 'L000' }],
    ['loans: missing', noLoans],
    ['loans: an id of no loan', { ...building, loanIds: ['L999'] }],
    ['loans: an empty id', { ...building, loanIds: [''] }],
    ['loans: a number', { ...building, loanIds: [0] }],
    ['loans: null', { ...building, loanIds: [null] }],
    ['loans: one named twice', { ...building, loanIds: [pool[0], pool[0]] }],
    ['loans: 51', { ...building, loanIds: [...pool, spare] }],
    // In `universe(seed)`, but it came to market after the launch.
    ['loans: one issued later', { ...building, loanIds: [later] }],

    ['senior fee: too low', { ...building, seniorFee: FEES.senior.min / 2 }],
    ['senior fee: too high', { ...building, seniorFee: FEES.senior.max * 2 }],
    ['senior fee: negative', { ...building, seniorFee: -0.0015 }],
    ['senior fee: NaN', { ...building, seniorFee: NaN }],
    ['senior fee: text', { ...building, seniorFee: '0.0015' }],
    ['senior fee: missing', noSeniorFee],
    ['sub fee: too low', { ...building, subFee: FEES.sub.min / 2 }],
    ['sub fee: too high', { ...building, subFee: FEES.sub.max * 2 }],
    ['sub fee: Infinity', { ...building, subFee: Infinity }],
    ['sub fee: null', { ...building, subFee: null }],

    ['launched: text', { ...good, launched: 'yes' }],
    ['launched: 1', { ...good, launched: 1 }],
    ['launched: missing', noLaunched],

    ['quarter: negative', { ...atLaunch, quarter: -1 }],
    ['quarter: 33', { ...atLaunch, quarter: QUARTERS + 1 }],
    ['quarter: a fraction', { ...atLaunch, quarter: 2.5 }],
    ['quarter: NaN', { ...atLaunch, quarter: NaN }],
    ['quarter: text', { ...atLaunch, quarter: '5' }],
    ['quarter: null', { ...atLaunch, quarter: null }],

    ['not launched, quarter 1', { ...building, quarter: 1 }],
    ['not launched, quarter 32', { ...building, quarter: QUARTERS }],
    ['not launched, with trades', { ...building, trades: good.trades }],
    ['not launched, in quarter 5 with trades', { ...good, launched: false }],

    ['trades: text', { ...atLaunch, trades: 'none' }],
    ['trades: missing', noTrades],
    ['trades: null in the list', { ...good, trades: [null] }],
    ['trades: a list in the list', { ...good, trades: [[]] }],
    ['trades: text in the list', { ...good, trades: ['sell'] }],
    ['trade: after the quarter reached', trade({ quarter: 6 })],
    ['trade: in quarter 0', trade({ quarter: 0 })],
    ['trade: in a negative quarter', trade({ quarter: -2 })],
    ['trade: in a fraction of a quarter', trade({ quarter: 2.5 })],
    ['trade: quarter as text', trade({ quarter: '2' })],
    ['trade: no quarter', trade({ quarter: undefined })],
    ['trade: neither a buy nor a sell', trade({ side: 'short' })],
    ['trade: no side', trade({ side: undefined })],
    ['trade: an id of no loan', trade({ loanId: 'L999' })],
    ['trade: a number for the loan', trade({ loanId: 7 })],
    ['trade: no loan', trade({ loanId: undefined })],
  ];
  for (const [why, raw] of bad) assert.equal(parseManagerSave(raw), null, why);

  // The saves those were made from all parse.
  assert.deepEqual(parseManagerSave(trade({})), good);
  assert.deepEqual(parseManagerSave(fresh(SEED)), fresh(SEED));
});

test('a seed is a whole number from 0 to 2^32 - 1', () => {
  for (const seed of [0, 1, SEED, 2 ** 31, MAX_SEED]) {
    assert.deepEqual(parseManagerSave(fresh(seed)), fresh(seed), `${seed}`);
    const investor = { v: 2, seed, pick: null, quarter: 0, actions: [] };
    assert.deepEqual(parseInvestorSave(investor), investor, `${seed}`);
  }
});

test('a launched game can be at any quarter from 0 to 32', () => {
  for (let quarter = 0; quarter <= QUARTERS; quarter++) {
    const save = { ...atLaunch, quarter };
    assert.deepEqual(parseManagerSave(save), save, `quarter ${quarter}`);
  }
});

test('a launched game must hold a pool that could launch', () => {
  // One loan short.
  const short = pool.slice(0, 49);
  assert.match(poolError(SEED, short)!, /Pick 1 more loan/);
  assert.equal(parseManagerSave({ ...good, loanIds: short }), null);
  assert.equal(parseManagerSave({ ...atLaunch, loanIds: short }), null);
  assert.equal(parseManagerSave({ ...atLaunch, loanIds: [] }), null);

  // Eight loans in one industry.
  const crowded = crowdedPool();
  assert.equal(crowded.length, 50);
  assert.match(poolError(CROWD_SEED, crowded)!, /Too many loans/);
  assert.equal(
    parseManagerSave({ ...atLaunch, seed: CROWD_SEED, loanIds: crowded }),
    null,
  );

  // Both pools are fine in a game that has not launched.
  for (const save of [
    { ...building, loanIds: short },
    { ...building, seed: CROWD_SEED, loanIds: crowded },
  ])
    assert.deepEqual(parseManagerSave(save), save);
});

test('a launched game must have fees that passed the launch test', () => {
  // Both fees at their highest leave equity buyers less than 12% a year.
  const greedy = { seniorFee: FEES.senior.max, subFee: FEES.sub.max };
  assert.ok(
    projectEquityReturn(SEED, pool, greedy.seniorFee, greedy.subFee) <
      LAUNCH_HURDLE,
  );
  assert.equal(parseManagerSave({ ...good, ...greedy }), null);
  assert.equal(parseManagerSave({ ...atLaunch, ...greedy }), null);
  // The same fees are fine while the pool is being built.
  assert.deepEqual(parseManagerSave({ ...building, ...greedy }), {
    ...building,
    ...greedy,
  });

  // For every subordinated fee in steps of 0.05%, a launched save parses
  // exactly when the launch test passes.
  let passed = 0;
  let failed = 0;
  for (let step = 2; step <= 20; step++) {
    const subFee = (step * 5) / 10000;
    const launches =
      projectEquityReturn(SEED, pool, good.seniorFee, subFee) >= LAUNCH_HURDLE;
    const parsed = parseManagerSave({ ...good, subFee });
    if (launches) assert.deepEqual(parsed, { ...good, subFee }, `${subFee}`);
    else assert.equal(parsed, null, `${subFee}`);
    if (launches) passed += 1;
    else failed += 1;
  }
  assert.ok(passed > 0 && failed > 0, `${passed} passed, ${failed} failed`);
});

test('trades stop at the quarter reached, and at quarter 16', () => {
  const sell = (quarter: number): Trade => ({
    quarter,
    side: 'sell',
    loanId: pool[0],
  });
  for (let quarter = 1; quarter <= QUARTERS; quarter++) {
    const last = Math.min(quarter, REINVEST_QUARTERS);
    const upTo = { ...atLaunch, quarter, trades: [sell(1), sell(last)] };
    assert.deepEqual(parseManagerSave(upTo), upTo, `quarter ${quarter}`);
    const past = { ...upTo, trades: [sell(last + 1)] };
    assert.equal(parseManagerSave(past), null, `quarter ${quarter}`);
  }
  // A game at its launch has made no trade.
  assert.equal(parseManagerSave({ ...atLaunch, trades: [sell(1)] }), null);

  // Whether a trade can be carried out is for the replay to say: it skips
  // the ones the rules refuse. Here the same loan is bought twice.
  const refused = {
    ...good,
    trades: [
      { quarter: 5, side: 'buy', loanId: later },
      { quarter: 5, side: 'buy', loanId: later },
    ],
  };
  assert.deepEqual(parseManagerSave(refused), refused);
});

test('a save holds at most 2,000 trades', () => {
  const many = (n: number) => ({
    ...atLaunch,
    quarter: REINVEST_QUARTERS,
    trades: Array.from(
      { length: n },
      (_, i): Trade => ({
        quarter: 1 + (i % REINVEST_QUARTERS),
        side: i % 2 === 0 ? 'sell' : 'buy',
        loanId: pool[0],
      }),
    ),
  });
  assert.equal(MAX_TRADES, 2000);
  assert.deepEqual(parseManagerSave(many(MAX_TRADES)), many(MAX_TRADES));
  assert.equal(parseManagerSave(many(MAX_TRADES + 1)), null);
});

test('investor saves', () => {
  assert.deepEqual(parseInvestorSave(invested), invested);
  assert.deepEqual(
    parseInvestorSave(JSON.parse(JSON.stringify(invested))),
    invested,
  );
  const choosing: InvestorSave = {
    v: 2,
    seed: SEED,
    pick: null,
    quarter: 0,
    actions: [],
  };
  assert.deepEqual(parseInvestorSave(choosing), choosing);
  assert.deepEqual(
    parseInvestorSave(JSON.parse(JSON.stringify(choosing))),
    choosing,
  );

  // Any of the ready-made CLOs can be the pick, at any quarter.
  const count = readyMade(SEED).length;
  assert.equal(count, 5);
  for (let pick = 0; pick < count; pick++)
    for (const quarter of [0, 1, QUARTERS]) {
      const save = { ...invested, pick, quarter };
      assert.deepEqual(parseInvestorSave(save), save, `${pick}, ${quarter}`);
    }

  const { pick: _pick, ...noPick } = { ...invested, quarter: 0 };
  const { v: _v, ...noVersion } = invested;
  const bad: [why: string, raw: unknown][] = [
    ['null', null],
    ['undefined', undefined],
    ['text', 'text'],
    ['a number', 7],
    ['an empty array', []],
    ['an array holding a save', [invested]],
    ['an empty object', {}],
    ['a manager save', good],
    ['v: 3', { ...invested, v: 3 }],
    ['v: missing', noVersion],
    ['seed: negative', { ...invested, seed: -1 }],
    ['seed: a fraction', { ...invested, seed: 0.5 }],
    ['seed: 2^32', { ...invested, seed: MAX_SEED + 1 }],
    ['seed: NaN', { ...invested, seed: NaN }],
    ['seed: text', { ...invested, seed: '42' }],
    ['pick: -1', { ...invested, pick: -1 }],
    ['pick: one past the last', { ...invested, pick: count }],
    ['pick: a fraction', { ...invested, pick: 1.5 }],
    ['pick: text', { ...invested, pick: '2' }],
    ['pick: an id', { ...invested, pick: 'typical' }],
    ['pick: missing', noPick],
    ['no pick, quarter 1', { ...choosing, quarter: 1 }],
    ['no pick, quarter 32', { ...choosing, quarter: QUARTERS }],
    ['quarter: negative', { ...invested, quarter: -1 }],
    ['quarter: 33', { ...invested, quarter: QUARTERS + 1 }],
    ['quarter: a fraction', { ...invested, quarter: 0.5 }],
    ['quarter: text', { ...invested, quarter: '7' }],
    ['quarter: missing', { v: 2, seed: SEED, pick: 2, actions: [] }],
    ['actions: missing', { v: 2, seed: SEED, pick: 2, quarter: 7 }],
    ['actions: not a list', { ...invested, actions: {} }],
  ];
  for (const [why, raw] of bad) assert.equal(parseInvestorSave(raw), null, why);
});

test('junk gives null and never throws', () => {
  const junk: unknown[] = [
    null,
    undefined,
    0,
    -0,
    NaN,
    '',
    '{}',
    true,
    Symbol('save'),
    10n,
    () => good,
    new Date(0),
    new Map([['v', 1]]),
    Object.create(null),
    [],
    [[]],
    { v: 1 },
    { v: 1, seed: SEED },
    { ...good, loanIds: { length: 50 } },
    { ...good, loanIds: [[pool[0]]] },
    { ...good, loanIds: new Array(1_000_000).fill(pool[0]) },
    { ...good, trades: { length: 1 } },
    { ...good, trades: [undefined] },
    { ...good, trades: [{ quarter: {}, side: [], loanId: null }] },
    { ...good, trades: new Array(1_000_000).fill(good.trades[0]) },
    { ...good, seed: { valueOf: () => SEED } },
    { ...good, quarter: [5] },
  ];
  for (const raw of junk) {
    assert.doesNotThrow(() => parseManagerSave(raw));
    assert.doesNotThrow(() => parseInvestorSave(raw));
    assert.equal(parseManagerSave(raw), null);
    assert.equal(parseInvestorSave(raw), null);
  }
});

test('a new seed starts a game that saves and loads', () => {
  const seeds = Array.from({ length: 50 }, () => newSeed());
  for (const seed of seeds) {
    assert.ok(Number.isInteger(seed), `${seed}`);
    assert.ok(seed >= 0 && seed <= MAX_SEED, `${seed}`);
    assert.deepEqual(parseManagerSave(fresh(seed)), fresh(seed));
    const investor = { v: 2, seed, pick: null, quarter: 0, actions: [] };
    assert.deepEqual(parseInvestorSave(investor), investor);
  }
  // Fifty draws from 2^32 numbers are not all the same one.
  assert.ok(new Set(seeds).size > 1);
});

test('a save from before the equity could decide anything loads with no decisions', () => {
  assert.deepEqual(
    parseInvestorSave({ v: 1, seed: SEED, pick: 2, quarter: 7 }),
    invested,
  );
  assert.deepEqual(
    parseInvestorSave({ v: 1, seed: SEED, pick: null, quarter: 0 }),
    { v: 2, seed: SEED, pick: null, quarter: 0, actions: [] },
  );
  assert.equal(
    parseInvestorSave({ v: 1, seed: SEED, pick: 2, quarter: 33 }),
    null,
  );
});

test("investor saves keep the equity's decisions, as the deal carried them out", () => {
  const pick = 1;
  type Run = ReturnType<typeof runDeal>;
  const wanted: Record<string, (run: Run) => boolean> = {
    refi: (r) => r.options!.refinance.refusal === null,
    reset: (r) => r.options!.reset.refusal === null,
    call: (r) => r.options!.call.refusal === null,
    refused: (r) => r.options!.refinance.refusal !== null,
  };
  // The first game from SEED on whose typical deal, after the non-call
  // period, has a quarter for each case: the first such quarter of each.
  let seed = SEED;
  let at: Record<string, number> = {};
  for (; seed < SEED + 200; seed++) {
    const deal = { ...readyMade(seed)[pick].input, seed };
    const runs = range(NON_CALL + 1, QUARTERS - 1).map((q) => runDeal(deal, q));
    at = {};
    for (const [name, holds] of Object.entries(wanted)) {
      const run = runs.find(holds);
      if (run) at[name] = run.quarter;
    }
    if (Object.keys(at).length === Object.keys(wanted).length) break;
  }
  const { refi, reset, call, refused } = at;
  assert.ok(refi && reset && call && refused, 'no game has every case');
  const save = (quarter: number, ...actions: EquityAction[]): InvestorSave => ({
    v: 2,
    seed,
    pick,
    quarter,
    actions,
  });

  const good: InvestorSave[] = [
    save(refi, { quarter: refi, kind: 'refinance' }),
    save(refi + 3, { quarter: refi, kind: 'refinance' }),
    save(reset + QUARTERS, { quarter: reset, kind: 'reset' }),
    save(call, { quarter: call, kind: 'call' }),
  ];
  for (const s of good) {
    assert.deepEqual(parseInvestorSave(s), s);
    assert.deepEqual(parseInvestorSave(JSON.parse(JSON.stringify(s))), s);
  }

  const bad: [why: string, raw: unknown][] = [
    [
      'past the end of a reset deal',
      save(reset + QUARTERS + 1, { quarter: reset, kind: 'reset' }),
    ],
    [
      'past the quarter of a call',
      save(call + 1, { quarter: call, kind: 'call' }),
    ],
    [
      'in the non-call period',
      save(20, { quarter: NON_CALL, kind: 'refinance' }),
    ],
    [
      'after the quarter reached',
      save(refi, { quarter: refi + 1, kind: 'refinance' }),
    ],
    ['an unknown kind', save(20, { quarter: 12, kind: 'sell' as 'call' })],
    [
      'a quarter that is not whole',
      save(20, { quarter: 12.5, kind: 'refinance' }),
    ],
    [
      'two in one quarter',
      save(
        20,
        { quarter: 12, kind: 'refinance' },
        { quarter: 12, kind: 'refinance' },
      ),
    ],
    [
      'out of order',
      save(
        20,
        { quarter: 14, kind: 'refinance' },
        { quarter: 12, kind: 'refinance' },
      ),
    ],
    [
      'a second reset',
      save(30, { quarter: 10, kind: 'reset' }, { quarter: 20, kind: 'reset' }),
    ],
    [
      'anything after a call',
      save(
        30,
        { quarter: 10, kind: 'call' },
        { quarter: 20, kind: 'refinance' },
      ),
    ],
    [
      'a decision the deal refused',
      save(refused, { quarter: refused, kind: 'refinance' }),
    ],
    [
      'a decision with nothing picked',
      {
        ...save(12, { quarter: 10, kind: 'refinance' }),
        pick: null,
        quarter: 0,
      },
    ],
    ['a decision that is not an object', { ...save(12), actions: ['call'] }],
    // The length is checked before any entry is read: reading one throws.
    [
      'too many decisions',
      {
        ...save(12),
        actions: Array.from({ length: 64 }, () => ({
          get quarter(): number {
            throw new Error('An entry was read');
          },
          kind: 'refinance',
        })),
      },
    ],
  ];
  for (const [why, raw] of bad) assert.equal(parseInvestorSave(raw), null, why);
});
