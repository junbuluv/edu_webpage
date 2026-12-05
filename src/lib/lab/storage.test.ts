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

test('short sales and the advanced setting are kept', () => {
  const withShorts = {
    ...good,
    shorts: true,
    orders: [
      ...good.orders,
      { at: '2000-04', asset: 'energy', side: 'short', dollars: 10_000 },
      { at: '2000-05', asset: 'energy', side: 'cover', fraction: 1 },
    ],
  };
  assert.deepEqual(parseSave(withShorts, isMonth), withShorts);
  assert.equal(parseSave({ ...good, shorts: 'yes' }, isMonth), null);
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
      orders: [{ at: '2000-02', asset: 'tech', side: 'borrow', dollars: 1 }],
    },
  ];
  for (const raw of bad) assert.equal(parseSave(raw, isMonth), null);
});
