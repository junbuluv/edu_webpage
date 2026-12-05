// Run: node --test src/lib/lab/storage.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSave } from './storage.ts';

const isMonth = (k: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
const good = {
  v: 1,
  start: '2000-01',
  current: '2000-06',
  cash: 100_000,
  orders: [
    { at: '2000-01', asset: 'tech', side: 'buy', dollars: 40_000 },
    { at: '2000-03', asset: 'tech', side: 'sell', fraction: 0.5 },
  ],
};

test('a valid save round-trips', () => {
  assert.deepEqual(parseSave(good, isMonth), good);
  const { current, ...today } = good;
  assert.deepEqual(parseSave(today, isMonth), today);
  assert.equal(current, '2000-06');
});

test('anything malformed means a fresh start', () => {
  const bad: unknown[] = [
    null,
    'text',
    [],
    { ...good, v: 2 },
    { ...good, start: '2000-13' },
    { ...good, current: '1999-12' },
    { ...good, cash: -1 },
    { ...good, cash: Infinity },
    { ...good, orders: 'none' },
    {
      ...good,
      orders: [{ at: '1999-12', asset: 'tech', side: 'buy', dollars: 1 }],
    },
    {
      ...good,
      orders: [{ at: '2000-07', asset: 'tech', side: 'buy', dollars: 1 }],
    },
    {
      ...good,
      orders: [{ at: '2000-02', asset: 'tech', side: 'buy', dollars: 0 }],
    },
    {
      ...good,
      orders: [{ at: '2000-02', asset: 'tech', side: 'sell', fraction: 2 }],
    },
    {
      ...good,
      orders: [{ at: '2000-02', asset: '<b>', side: 'buy', dollars: 1 }],
    },
    {
      ...good,
      orders: [{ at: '2000-02', asset: 'tech', side: 'short', dollars: 1 }],
    },
  ];
  for (const raw of bad) assert.equal(parseSave(raw, isMonth), null);
});
