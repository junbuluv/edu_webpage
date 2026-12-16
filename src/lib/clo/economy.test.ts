// Run: node --test src/lib/clo/economy.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../cases/random.ts';
import {
  INDUSTRIES,
  LONGEST,
  QUARTERS,
  REINVEST_QUARTERS,
  drawEconomy,
  hashSeed,
  noteMarket,
  stepRating,
} from './economy.ts';
import type { EconomyState, Rating, Status } from './economy.ts';

const RATINGS: Rating[] = ['BB', 'B', 'CCC'];
const PATHS = 20000;

/**
 * The share of a fine, even grid of `u` on which `stepRating` gives each
 * outcome: the one-quarter odds the function implies.
 */
function odds(rating: Rating, state: EconomyState, hit: boolean) {
  const n = 200000;
  const share: Record<Status, number> = { BB: 0, B: 0, CCC: 0, D: 0 };
  for (let k = 0; k < n; k++)
    share[stepRating(rating, state, hit, (k + 0.5) / n)] += 1 / n;
  return share;
}

test('the deal runs 32 quarters, the first 16 with reinvestment', () => {
  assert.equal(QUARTERS, 32);
  assert.equal(REINVEST_QUARTERS, 16);
});

test('there are 12 industries, each named once', () => {
  assert.equal(INDUSTRIES.length, 12);
  assert.equal(new Set(INDUSTRIES).size, 12);
});

test('drawEconomy is deterministic and starts normal', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 300; seed++) {
    const path = drawEconomy(seed);
    assert.deepEqual(drawEconomy(seed), path);
    assert.equal(path.states.length, 33);
    assert.equal(path.hit.length, 33);
    assert.equal(path.states[0], 'normal');
    for (let q = 0; q <= QUARTERS; q++) {
      const hit = path.hit[q];
      if (path.states[q] === 'normal') {
        assert.equal(hit.length, 0, `seed ${seed} quarter ${q}`);
        continue;
      }
      assert.equal(hit.length, 3, `seed ${seed} quarter ${q}`);
      assert.equal(new Set(hit).size, 3, 'three different industries');
      for (const i of hit)
        assert.ok(Number.isInteger(i) && i >= 0 && i < INDUSTRIES.length);
      // The same industries are hit for the whole recession.
      if (path.states[q - 1] === 'recession')
        assert.deepEqual(hit, path.hit[q - 1]);
    }
    seen.add(path.states.join());
  }
  assert.ok(seen.size > 50, 'different seeds draw different economies');
  assert.equal(drawEconomy(7, 40).states.length, 41);
});

test('recessions come about once a decade', () => {
  let withRecession = 0;
  for (let seed = 1; seed <= PATHS; seed++)
    if (drawEconomy(seed, 32).states.includes('recession')) withRecession++;
  const share = withRecession / PATHS;
  assert.ok(share >= 0.45 && share <= 0.65, `share ${share}`);

  // Length is measured on one long path, so that the end of a 32-quarter
  // game does not cut recessions short.
  const { states } = drawEconomy(1, 200000);
  let recessions = 0;
  let recessionQuarters = 0;
  for (let q = 1; q < states.length; q++) {
    if (states[q] !== 'recession') continue;
    recessionQuarters++;
    if (states[q - 1] === 'normal') recessions++;
  }
  const meanLength = recessionQuarters / recessions;
  assert.ok(recessions > 1000, `${recessions} recessions`);
  assert.ok(meanLength >= 5 && meanLength <= 7, `mean length ${meanLength}`);
});

test("ten-year default rates match Moody's", () => {
  const TEN_YEAR: Record<Rating, number> = { BB: 0.14, B: 0.27, CCC: 0.52 };
  const economies = Array.from({ length: PATHS }, (_, i) => drawEconomy(i, 40));
  for (const start of RATINGS) {
    let defaults = 0;
    for (let i = 0; i < PATHS; i++) {
      const { states, hit } = economies[i];
      const rand = mulberry32(i + 7919);
      const industry = i % 12;
      let status: Status = start;
      for (let q = 1; q <= 40 && status !== 'D'; q++)
        status = stepRating(
          status,
          states[q],
          hit[q].includes(industry),
          rand(),
        );
      if (status === 'D') defaults++;
    }
    const share = defaults / PATHS;
    assert.ok(
      Math.abs(share - TEN_YEAR[start]) <= 0.02,
      `${start}: ${share} against ${TEN_YEAR[start]}`,
    );
  }
});

test('recessions raise default odds', () => {
  for (const rating of RATINGS) {
    const normal = odds(rating, 'normal', false).D;
    const recession = odds(rating, 'recession', false).D;
    const hit = odds(rating, 'recession', true).D;
    assert.ok(normal > 0, `${rating} can default in normal times`);
    assert.ok(recession >= 2.5 * normal, `${rating}: ${recession} v ${normal}`);
    assert.ok(hit > recession, `${rating}: a hit industry defaults more`);
  }
});

test('recessions bring more downgrades and fewer upgrades', () => {
  const normal = odds('B', 'normal', false);
  const recession = odds('B', 'recession', false);
  assert.ok(recession.CCC > normal.CCC);
  assert.ok(recession.BB < normal.BB);
});

test('a rating moves one step at a time: default, then down, then up', () => {
  const states: EconomyState[] = ['normal', 'recession'];
  for (const state of states)
    for (const hit of [false, true]) {
      for (const rating of RATINGS) {
        assert.equal(stepRating(rating, state, hit, 0), 'D');
        assert.equal(stepRating(rating, state, hit, 0.999999), rating);
      }
      // As u rises the outcome goes through these in order, never back.
      const order: Record<Rating, Status[]> = {
        BB: ['D', 'B', 'BB'],
        B: ['D', 'CCC', 'BB', 'B'],
        CCC: ['D', 'B', 'CCC'],
      };
      for (const rating of RATINGS) {
        const seen: Status[] = [];
        for (let k = 0; k < 20000; k++) {
          const s = stepRating(rating, state, hit, (k + 0.5) / 20000);
          if (seen[seen.length - 1] !== s) seen.push(s);
        }
        assert.deepEqual(seen, order[rating], `${rating} ${state} ${hit}`);
      }
    }
});

test('hashSeed gives a repeatable 32-bit number for a seed and a key', () => {
  const seen = new Set<number>();
  for (let seed = 0; seed < 200; seed++)
    for (const key of ['L000', 'L001', 'L217', 'economy']) {
      const h = hashSeed(seed, key);
      assert.equal(hashSeed(seed, key), h);
      assert.ok(Number.isInteger(h) && h >= 0 && h <= 0xffffffff);
      seen.add(h);
    }
  assert.equal(seen.size, 800, 'no two of these seeds and keys collide');
});

test('a longer economy begins with the shorter one', () => {
  // A deal that is reset runs past quarter 32; the quarters before stay put.
  assert.equal(LONGEST, 63);
  for (let seed = 1; seed <= 20; seed++) {
    const short = drawEconomy(seed);
    const long = drawEconomy(seed, LONGEST);
    assert.equal(long.states.length, LONGEST + 1);
    assert.deepEqual(long.states.slice(0, QUARTERS + 1), short.states);
    assert.deepEqual(long.hit.slice(0, QUARTERS + 1), short.hit);
    assert.deepEqual(
      noteMarket(seed, long.states).slice(0, QUARTERS + 1),
      noteMarket(seed, short.states),
    );
  }
});

test('the note market starts at the launch spreads and follows the economy', () => {
  const normal: number[] = [];
  const recession: number[] = [];
  for (let seed = 1; seed <= 200; seed++) {
    const { states } = drawEconomy(seed, LONGEST);
    const path = noteMarket(seed, states);
    assert.equal(path.length, states.length);
    assert.equal(path[0], 1);
    assert.deepEqual(noteMarket(seed, states), path);
    // Past the first two years, once it has settled.
    for (let q = 9; q <= LONGEST; q++)
      (states[q] === 'normal' ? normal : recession).push(path[q]);
  }
  const median = (xs: number[]) =>
    [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  // Calm years: half the quarters 8% to 18% under the launch spreads, as
  // measured (median 0.87), and at least 10% under in most quarters.
  assert.ok(median(normal) > 0.8 && median(normal) < 0.92);
  assert.ok(normal.filter((m) => m <= 0.9).length > normal.length / 2);
  // Recessions: much wider (median 1.43 as measured).
  assert.ok(median(recession) > 1.3);
});
