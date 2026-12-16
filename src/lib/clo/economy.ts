// The random economy behind the CLO game in the Finance Lab: which quarters
// are a recession, which industries a recession hits, and the odds that a
// loan's rating moves or the loan defaults in one quarter. Everything is
// drawn from a seed, so a saved seed replays the same game. Pure and
// alias-free so `node --test` can run it.
import { mulberry32 } from '../cases/random.ts';

export type Rating = 'BB' | 'B' | 'CCC';
/** The ratings, best first. */
export const RATINGS: readonly Rating[] = ['BB', 'B', 'CCC'];
/** A loan's rating, or D once it has defaulted. */
export type Status = Rating | 'D';
export type EconomyState = 'normal' | 'recession';

/** The deal's life: quarter 0 is launch, the deal ends after quarter 32. */
export const QUARTERS = 32;
/** The manager may trade in quarters 1 to 16. */
export const REINVEST_QUARTERS = 16;
/**
 * The longest a deal can run: a reset in quarter 31, the last before the
 * deal would end, gives it 32 more quarters.
 */
export const LONGEST = 2 * QUARTERS - 1;

export const INDUSTRIES: readonly string[] = [
  'Software',
  'Healthcare services',
  'Business services',
  'Chemicals',
  'Media',
  'Telecom',
  'Retail',
  'Food and beverage',
  'Building products',
  'Leisure',
  'Auto parts',
  'Packaging',
];

/** Share of a defaulted loan's par that is recovered. Illustrative. */
export const RECOVERY: Record<EconomyState, number> = {
  normal: 0.65,
  recession: 0.45,
};

/**
 * Spread over SOFR the market asks of each rating. B loans pay SOFR + 3.5%
 * in normal times, as in the CLO lesson's example. Illustrative.
 */
export const MARKET_SPREAD: Record<EconomyState, Record<Rating, number>> = {
  normal: { BB: 0.0225, B: 0.035, CCC: 0.06 },
  recession: { BB: 0.04, B: 0.06, CCC: 0.11 },
};

/** Chance per quarter that a loan repays early at par. Illustrative. */
export const PREPAY: Record<EconomyState, number> = {
  normal: 0.03,
  recession: 0.01,
};

export interface EconomyPath {
  /** The state in each quarter; `states[0]`, the launch, is normal. */
  states: EconomyState[];
  /** The industries (indexes into INDUSTRIES) hit in each quarter. */
  hit: number[][];
}

/** Chance per quarter that normal times turn into a recession. */
const RECESSION_START = 0.025;
/** Chance per quarter that a recession ends: six quarters on average. */
const RECESSION_END = 1 / 6;
/** How many industries each recession hits harder than the rest. */
const HIT_INDUSTRIES = 3;

/**
 * A 32-bit number from a seed and a key (FNV-1a over the key, then a final
 * mix), so each loan and the economy get their own random stream.
 */
export function hashSeed(seed: number, key: string): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * One game's economy. It starts normal; a recession begins in about one
 * quarter in 40 (once a decade) and then ends with chance 1/6 a quarter.
 * Each recession hits three industries, the same ones until it ends.
 */
export function drawEconomy(seed: number, quarters = QUARTERS): EconomyPath {
  const rand = mulberry32(hashSeed(seed, 'economy'));
  const states: EconomyState[] = ['normal'];
  const hit: number[][] = [[]];
  for (let q = 1; q <= quarters; q++) {
    const u = rand();
    if (states[q - 1] === 'normal') {
      if (u < RECESSION_START) {
        const industries: number[] = [];
        while (industries.length < HIT_INDUSTRIES) {
          const i = Math.floor(rand() * INDUSTRIES.length);
          if (!industries.includes(i)) industries.push(i);
        }
        states.push('recession');
        hit.push(industries.sort((a, b) => a - b));
      } else {
        states.push('normal');
        hit.push([]);
      }
    } else if (u < RECESSION_END) {
      states.push('normal');
      hit.push([]);
    } else {
      states.push('recession');
      hit.push(hit[q - 1]);
    }
  }
  return { states, hit };
}

/**
 * Where the market for CLO notes heads in each state, as a multiple of the
 * spreads the notes pay at launch, and how much of last quarter's level it
 * keeps each quarter. Illustrative.
 */
const NOTE_MARKET: Record<EconomyState, { level: number; keep: number }> = {
  normal: { level: 0.85, keep: 0.75 },
  recession: { level: 1.5, keep: 0.5 },
};
/** The typical size of a quarter's random step in the note market. */
const NOTE_STEP = 0.05;

/**
 * How wide the market for CLO notes is in each quarter of `states`, as a
 * multiple of the spreads the notes pay at launch: 1 at launch. Each
 * quarter it moves part of the way toward the level for that quarter's
 * state (tighter in normal times, much wider in a recession), plus a small
 * random step. Drawn from its own stream, so it never changes the economy
 * or the loans.
 */
export function noteMarket(seed: number, states: EconomyState[]): number[] {
  const rand = mulberry32(hashSeed(seed, 'notes'));
  const path = [1];
  let log = 0;
  for (let q = 1; q < states.length; q++) {
    const { level, keep } = NOTE_MARKET[states[q]];
    // A uniform step with standard deviation NOTE_STEP.
    const step = (rand() * 2 - 1) * NOTE_STEP * Math.sqrt(3);
    log = keep * log + (1 - keep) * Math.log(level) + step;
    path.push(Math.exp(log));
  }
  return path;
}

interface Odds {
  /** Chance per quarter of moving one rating up. */
  up: number;
  /** Chance per quarter of moving one rating down. */
  down: number;
  /** Chance per quarter of defaulting. */
  default: number;
}

/** A recession halves upgrades, doubles downgrades and triples defaults. */
const inRecession = (o: Odds): Odds => ({
  up: o.up * 0.5,
  down: o.down * 2,
  default: o.default * 3,
});

// Calibrated so ten-year default rates match Moody's long-run averages
// (Ba 14%, B 27%, Caa-C 52%), as shown in the Credit Risk and Spreads lesson.
// The match is for the average game: mostly normal times, some recessions.
const NORMAL: Record<Rating, Odds> = {
  BB: { up: 0, down: 0.02, default: 0.0015 },
  B: { up: 0.01, down: 0.015, default: 0.0035 },
  CCC: { up: 0.03, down: 0, default: 0.022 },
};

/** Chance that a loan rated `rating` defaults in one normal quarter. */
export const normalDefault = (rating: Rating): number => NORMAL[rating].default;

const TRANSITIONS: Record<EconomyState, Record<Rating, Odds>> = {
  normal: NORMAL,
  recession: {
    BB: inRecession(NORMAL.BB),
    B: inRecession(NORMAL.B),
    CCC: inRecession(NORMAL.CCC),
  },
};

/** A loan in an industry the recession hits is twice as likely to default. */
const HIT_MULTIPLIER = 2;

const ONE_UP: Record<Rating, Rating> = { BB: 'BB', B: 'BB', CCC: 'B' };
const ONE_DOWN: Record<Rating, Rating> = { BB: 'B', B: 'CCC', CCC: 'CCC' };

/**
 * One quarter's move for a loan rated `rating`, from a uniform number `u`
 * in [0, 1): the lowest values default, the next move it down a rating, the
 * next up, and the rest leave it unchanged. `hit` says the loan's industry
 * is one the current recession hits.
 */
export function stepRating(
  rating: Rating,
  state: EconomyState,
  hit: boolean,
  u: number,
): Status {
  const odds = TRANSITIONS[state][rating];
  const toDefault = odds.default * (hit ? HIT_MULTIPLIER : 1);
  if (u < toDefault) return 'D';
  if (u < toDefault + odds.down) return ONE_DOWN[rating];
  if (u < toDefault + odds.down + odds.up) return ONE_UP[rating];
  return rating;
}
