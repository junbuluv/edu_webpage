// Run: node --test src/lib/lab/contest.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contestFormError,
  contestWindow,
  isMessageCode,
  joinError,
  newOrderError,
  nicknameError,
  notBeforeDay,
  parseStoredOrders,
  phaseOf,
  resolveOrders,
  standings,
  type Contest,
  type StoredOrder,
} from './contest.ts';
import type { Market } from './portfolio.ts';

const C: Contest = {
  startsOn: '2026-12-07',
  endsOn: '2027-01-29',
  shortsAllowed: false,
  closedAt: null,
};

test('phases and joining: open through the start day, enrolled only', () => {
  assert.equal(phaseOf(C, '2026-12-06'), 'upcoming');
  assert.equal(phaseOf(C, '2026-12-07'), 'running');
  assert.equal(phaseOf(C, '2027-01-30'), 'ended');
  assert.equal(
    phaseOf({ ...C, closedAt: '2026-12-10' }, '2026-12-08'),
    'ended',
  );
  assert.equal(joinError(C, '2026-12-07', true), null);
  assert.equal(joinError(C, '2026-12-08', true), 'joining_closed');
  assert.equal(joinError(C, '2026-12-01', false), 'not_enrolled');
  assert.equal(joinError(C, '2027-02-01', true), 'ended');
});

test('nicknames: 3 to 24 plain characters, no edge spaces', () => {
  assert.equal(nicknameError('Value Hunter_1'), null);
  assert.equal(nicknameError('ab'), 'nickname_length');
  assert.equal(nicknameError(' padded'), 'nickname_spaces');
  assert.equal(nicknameError('<script>'), 'nickname_chars');
  assert.ok(isMessageCode('nickname_taken'));
  assert.equal(isMessageCode('toString'), false);
  assert.equal(isMessageCode('<b>'), false);
});

test('an order fills at the first close still to come', () => {
  // 15:59 and 16:00 New York time on a winter day (UTC-5).
  assert.equal(notBeforeDay(new Date('2026-12-07T20:59:00Z')), '2026-12-07');
  assert.equal(notBeforeDay(new Date('2026-12-07T21:00:00Z')), '2026-12-08');
  // Just after midnight in New York is still before that day's close.
  assert.equal(notBeforeDay(new Date('2026-12-08T05:30:00Z')), '2026-12-08');
});

const order = (
  o: Partial<StoredOrder> & Pick<StoredOrder, 'notBefore'>,
): StoredOrder =>
  ({
    asset: 'AAPL',
    side: 'buy',
    dollars: 50_000,
    placedAt: '2026-12-01T15:00:00Z',
    ...o,
  }) as StoredOrder;

test('stored orders parse strictly', () => {
  const good = [order({ notBefore: '2026-12-07' })];
  assert.deepEqual(parseStoredOrders(good), good);
  assert.equal(parseStoredOrders('[]'), null);
  assert.equal(parseStoredOrders([{ ...good[0], asset: 'x;y' }]), null);
  assert.equal(parseStoredOrders([{ ...good[0], dollars: -1 }]), null);
  assert.equal(
    parseStoredOrders([
      {
        asset: 'AAPL',
        side: 'sell',
        fraction: 2,
        placedAt: good[0].placedAt,
        notBefore: '2026-12-07',
      },
    ]),
    null,
  );
});

// Five trading days; the contest starts on the second (a Monday).
const days = [
  '2026-12-04',
  '2026-12-07',
  '2026-12-08',
  '2026-12-09',
  '2026-12-10',
];
const market: Market = {
  periods: days,
  prices: { SPY: [600, 600, 606, 612, 618], AAPL: [200, 200, 210, 220, 200] },
  cashReturns: days.map(() => 0),
};

test('orders resolve to the first stored day on or after their date', () => {
  const { filled, pending } = resolveOrders(
    [
      order({ notBefore: '2026-12-05' }), // a Saturday: Monday's close
      order({ notBefore: '2026-12-09', asset: 'SPY' }),
      order({ notBefore: '2026-12-11' }), // no close yet
    ],
    days,
    1,
  );
  assert.deepEqual(
    filled.map((o) => [o.at, o.asset]),
    [
      ['2026-12-07', 'AAPL'],
      ['2026-12-09', 'SPY'],
    ],
  );
  assert.equal(pending.length, 1);
  assert.deepEqual(contestWindow(C, days), { start: 1, end: 4 });
  assert.equal(contestWindow({ ...C, startsOn: '2026-12-11' }, days), null);
});

test('a new order is checked against the book after pending orders', () => {
  const pending = [order({ notBefore: '2026-12-11', dollars: 80_000 })];
  const next = order({ notBefore: '2026-12-11', dollars: 30_000 });
  assert.equal(newOrderError(C, market, [], next), null);
  assert.equal(newOrderError(C, market, pending, next), 'Not enough cash.');
  const short = order({ notBefore: '2026-12-11', side: 'short' });
  assert.match(newOrderError(C, market, [], short) ?? '', /short sales/);
  const late = order({ notBefore: '2027-02-01' });
  assert.match(newOrderError(C, market, [], late) ?? '', /ends before/);
});

test('standings: ranks wait for enough days, then go by Sharpe', () => {
  // A month of days with smooth gains for one stock and noise for another.
  const n = 25;
  const d = Array.from({ length: n }, (_, i) => {
    const t = new Date(Date.UTC(2026, 11, 7 + i));
    return t.toISOString().slice(0, 10);
  });
  const m: Market = {
    periods: d,
    prices: {
      SPY: d.map((_, i) => 600 * (1 + 0.001 * i + 0.01 * Math.sin(i))),
      STEADY: d.map((_, i) => 100 * 1.002 ** i * (1 + 0.001 * Math.sin(3 * i))),
      WILD: d.map((_, i) => 100 * 1.004 ** i * (1 + 0.05 * Math.sin(2 * i))),
    },
    cashReturns: d.map(() => 0),
  };
  const c: Contest = { ...C, startsOn: d[0], endsOn: d[n - 1] };
  const buy = (asset: string, dollars: number) =>
    order({ asset, dollars, notBefore: d[0] });
  const rows = standings(c, m, null, 'SPY', [
    { userId: 'a', nickname: 'Wild', orders: [buy('WILD', 100_000)] },
    { userId: 'b', nickname: 'Steady', orders: [buy('STEADY', 100_000)] },
    { userId: 'c', nickname: 'Cash', orders: [] },
    { userId: 'd', nickname: 'Dabble', orders: [buy('WILD', 10_000)] },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.nickname, r.rank, r.status]),
    [
      ['Steady', 1, 'ranked'],
      ['Wild', 2, 'ranked'],
      ['Dabble', null, 'under_invested'],
      ['Cash', null, 'under_invested'],
    ],
  );
  assert.ok(rows[1].totalReturn > rows[0].totalReturn, 'Wild earned more');
  assert.equal(rows[3].totalReturn, 0);
  // Before ten trading days nobody is ranked.
  const early = standings({ ...c, endsOn: d[5] }, m, null, 'SPY', [
    { userId: 'b', nickname: 'Steady', orders: [buy('STEADY', 100_000)] },
  ]);
  assert.equal(early[0].status, 'too_early');
  assert.equal(early[0].rank, null);
});

test('a new contest needs a title and days from today on', () => {
  assert.equal(
    contestFormError('Fall contest', '2026-12-07', '2027-01-29', '2026-12-05'),
    null,
  );
  assert.equal(
    contestFormError('', '2026-12-07', '2027-01-29', '2026-12-05'),
    'title',
  );
  assert.equal(
    contestFormError('x', '2026-12-04', '2027-01-29', '2026-12-05'),
    'dates',
  );
  assert.equal(
    contestFormError('x', '2026-12-07', '2026-12-07', '2026-12-05'),
    'dates',
  );
  assert.equal(
    contestFormError('x', '12/07/2026', '2027-01-29', '2026-12-05'),
    'dates',
  );
});
