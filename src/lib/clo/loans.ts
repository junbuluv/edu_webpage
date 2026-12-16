// The loans of the CLO game in the Finance Lab: the fictional companies a
// game offers, what happens to each loan quarter by quarter, and its market
// price. Everything is drawn from the game's seed. Pure and alias-free so
// `node --test` can run it.
import { mulberry32 } from '../cases/random.ts';
import {
  INDUSTRIES,
  MARKET_SPREAD,
  PREPAY,
  RECOVERY,
  LONGEST,
  REINVEST_QUARTERS,
  hashSeed,
  stepRating,
} from './economy.ts';
import type { EconomyPath, EconomyState, Rating, Status } from './economy.ts';

export interface Loan {
  id: string;
  /** A fictional company. */
  name: string;
  /** Index into INDUSTRIES. */
  industry: number;
  /** The rating when the loan was issued. */
  rating: Rating;
  /** Spread over SOFR, a decimal per year. */
  spread: number;
  /** The quarter the loan first appears on the menu. */
  issued: number;
  /** The quarter the loan repays at par. */
  maturity: number;
}

export interface LoanFate {
  /**
   * The loan's status in each quarter of the economy's path. Quarters up to
   * `issued` hold the rating at issue. Once the loan has defaulted, repaid
   * early or matured, later quarters repeat its last status.
   */
  status: Status[];
  /** The quarter the loan defaulted, if it did. */
  defaulted: number | null;
  /** The quarter the loan repaid early at par, if it did. */
  prepaid: number | null;
}

// Company names are an invented first word plus the industry, for example
// "Thistlemere Packaging". The first words are joined from the two lists
// below. They were screened by reading the whole list and by web searches
// on ten of them; BARRED_WORDS holds the ones that matched a real business.
// The words of LATER_NAME_ENDS were screened the same way on 2026-12-16
// (eight searched, none matched; known words, places and names barred).
// The rest were not all searched, so the pages label every company as
// fictional.
const NAME_STARTS = [
  'Brindle',
  'Tallow',
  'Marrow',
  'Thistle',
  'Kestrel',
  'Sorrel',
  'Yarrow',
  'Osier',
  'Larch',
  'Cobble',
  'Fennel',
  'Mallow',
  'Tansy',
  'Umber',
  'Vetch',
  'Quince',
  'Bramble',
  'Pippin',
  'Dapple',
  'Ember',
  'Garnet',
  'Heron',
  'Linnet',
  'Kettle',
  'Lantern',
  'Nettle',
  'Oriel',
  'Plover',
  'Russet',
  'Sable',
];
const NAME_ENDS = [
  'wood',
  'mere',
  'wick',
  'holt',
  'combe',
  'stead',
  'vale',
  'crest',
  'field',
  'gate',
  'moor',
  'ridge',
];
/**
 * More endings, for the loans that come to market after quarter 16, which
 * only a deal that has been reset can buy. Their words come after every
 * word of the first lists, so no earlier company changes its name.
 */
const LATER_NAME_ENDS = ['brook', 'ton', 'hurst', 'thorpe', 'dale', 'shaw'];
/** Joined words that are the names of real businesses; never used. */
const BARRED_WORDS = [
  'Bramblecrest', // garden furniture
  'Bramblewood', // soap
  'Brindlewood', // a small UK company
  'Embercombe', // a retreat centre
  'Embergate', // computer consulting
  'Emberton', // a village
  'Emberwood', // timber crafts
  'Herondale', // a family in a novel series
  'Herongate', // an investment firm
  'Heronshaw', // an old word for a heron
  'Heronwood', // a plant nursery
  'Kettlebrook', // a place
  'Larchwood', // cutting boards
  'Nettleton', // a village and a surname
  'Sorrelridge', // fruit spreads, spelled Sorrell Ridge
  'Tallowmere', // a video game
];
/** How each industry reads in a company name, in INDUSTRIES order. */
const INDUSTRY_NOUNS = [
  'Software',
  'Healthcare',
  'Business Services',
  'Chemicals',
  'Media',
  'Telecom',
  'Retail',
  'Foods',
  'Building Products',
  'Leisure',
  'Auto Parts',
  'Packaging',
];

/**
 * Every invented first word, each used once: the words of NAME_ENDS in a
 * random order, then those of LATER_NAME_ENDS in a random order.
 */
function shuffledPrefixes(rand: () => number): string[] {
  const batch = (ends: string[]) => {
    const words: string[] = [];
    for (const start of NAME_STARTS)
      for (const end of ends) {
        // Skip a doubled letter at the join ("Marrowwood").
        if (start[start.length - 1] === end[0]) continue;
        if (!BARRED_WORDS.includes(start + end)) words.push(start + end);
      }
    for (let i = words.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [words[i], words[j]] = [words[j], words[i]];
    }
    return words;
  };
  const first = batch(NAME_ENDS);
  return [...first, ...batch(LATER_NAME_ENDS)];
}

type Mix = [rating: Rating, loans: number][];
/** The 90 loans on the menu at launch. */
const LAUNCH_MIX: Mix = [
  ['BB', 25],
  ['B', 55],
  ['CCC', 10],
];
/** The 8 new loans that come to market each quarter of reinvestment. */
const QUARTERLY_MIX: Mix = [
  ['BB', 2],
  ['B', 5],
  ['CCC', 1],
];
/** Spreads are quoted in steps of 0.05% a year. */
const SPREAD_STEP = 0.0005;

/**
 * Every loan a game can offer: 90 at launch (ids L000 to L089, 12 to 28
 * quarters to maturity) and 8 more in each of quarters 1 to 47 (20 to 28
 * quarters to maturity). Only a deal that has been reset can buy a loan
 * issued after quarter 16, since only its reinvestment runs past 16, to
 * quarter 47 at most. A
 * loan pays the normal market spread for its rating plus between -0.25%
 * and +0.75%. Illustrative.
 */
export function universe(seed: number): Loan[] {
  const rand = mulberry32(hashSeed(seed, 'universe'));
  const pick = (n: number) => Math.floor(rand() * n);
  // Names draw from their own stream, so barring one more word changes
  // names only, never a loan's industry, spread or maturity.
  const prefixes = shuffledPrefixes(mulberry32(hashSeed(seed, 'names')));
  const loans: Loan[] = [];
  const issue = (
    issued: number,
    mix: Mix,
    minLife: number,
    maxLife: number,
  ) => {
    for (const [rating, count] of mix)
      for (let k = 0; k < count; k++) {
        const n = loans.length;
        const industry = pick(INDUSTRIES.length);
        const marketSteps = Math.round(
          MARKET_SPREAD.normal[rating] / SPREAD_STEP,
        );
        loans.push({
          id: `L${String(n).padStart(3, '0')}`,
          name: `${prefixes[n]} ${INDUSTRY_NOUNS[industry]}`,
          industry,
          rating,
          // From 5 steps under the market spread to 15 over. A whole number
          // over 10,000 gives a clean decimal (0.0415, not 0.04149999...).
          spread: ((marketSteps + pick(21) - 5) * 5) / 10000,
          issued,
          maturity: issued + minLife + pick(maxLife - minLife + 1),
        });
      }
  };
  issue(0, LAUNCH_MIX, 12, 28);
  // The last quarter a reset deal can reinvest in.
  const lastIssue = LONGEST - REINVEST_QUARTERS;
  for (let q = 1; q <= lastIssue; q++) issue(q, QUARTERLY_MIX, 20, 28);
  return loans;
}

/**
 * What happens to one loan over the economy's path. The loan draws from its
 * own random stream, set by the seed and its id, so its fate is the same
 * whoever holds it and whatever else is in the pool. Each quarter after
 * issue the rating may move or the loan may default; a loan still standing
 * may then repay early, and at maturity it repays at par.
 */
export function fateOf(
  seed: number,
  loan: Loan,
  economy: EconomyPath,
): LoanFate {
  const rand = mulberry32(hashSeed(seed, loan.id));
  const status: Status[] = [];
  let defaulted: number | null = null;
  let prepaid: number | null = null;
  let now: Status = loan.rating;
  for (let q = 0; q < economy.states.length; q++) {
    const outstanding =
      q > loan.issued && q <= loan.maturity && prepaid === null;
    if (outstanding && now !== 'D') {
      const state = economy.states[q];
      const hit = economy.hit[q].includes(loan.industry);
      // Both numbers are drawn every quarter, used or not.
      const move = rand();
      const early = rand();
      now = stepRating(now, state, hit, move);
      if (now === 'D') defaulted = q;
      else if (q < loan.maturity && early < PREPAY[state]) prepaid = q;
    }
    status.push(now);
  }
  return { status, defaulted, prepaid };
}

/** The price counts a spread that is too low for at most this many years. */
const MAX_DISCOUNT_YEARS = 3;
const MIN_PRICE = 30;

/**
 * A loan's market price per 100 of par in `quarter`: par less the spread it
 * pays below what the market now asks of its status, for each year left up
 * to three. A defaulted loan is worth its expected recovery. Illustrative.
 */
export function priceOf(
  loan: Loan,
  status: Status,
  state: EconomyState,
  quarter: number,
): number {
  if (status === 'D') return RECOVERY[state] * 100;
  const yearsLeft = (loan.maturity - quarter) / 4;
  const years = Math.max(0, Math.min(yearsLeft, MAX_DISCOUNT_YEARS));
  const price =
    100 - (MARKET_SPREAD[state][status] - loan.spread) * 100 * years;
  // Loans can be repaid at par at any time, so they do not trade above 100.
  return Math.min(100, Math.max(MIN_PRICE, price));
}
