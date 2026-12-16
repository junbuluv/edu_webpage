// What the CLO game saves in the visitor's browser (localStorage): the
// game's seed and the player's decisions. The loans, the economy and every
// payment are replayed from those each time, never saved. Pure and
// alias-free so `node --test` can run it. Anything that does not parse
// means a fresh game, never a crash.
import { FEES, NON_CALL, POOL_LOTS } from './deal.ts';
import { LONGEST, QUARTERS, REINVEST_QUARTERS } from './economy.ts';
import { universe } from './loans.ts';
import { READY_MADE_COUNT, readyMade } from './managers.ts';
import {
  LAUNCH_HURDLE,
  endOf,
  launchMenu,
  poolError,
  projectEquityReturn,
  runDeal,
} from './simulate.ts';
import type { EquityAction, Trade } from './simulate.ts';

/** Where the manager's game is kept in localStorage. */
export const MANAGER_KEY = 'edu_web:lab_clo_manager';
/** Where the equity investor's game is kept in localStorage. */
export const INVESTOR_KEY = 'edu_web:lab_clo_investor';

/** The manager's game: enough to replay it with `runDeal`. */
export interface ManagerSave {
  v: 1;
  seed: number;
  /**
   * The starting pool: loans from the launch menu, each once. Up to 50
   * while the pool is being built; exactly 50 once the deal has launched.
   */
  loanIds: string[];
  /** The two fees, each a share of the pool a year, within `FEES`. */
  seniorFee: number;
  subFee: number;
  /** False while the player is still building the pool. */
  launched: boolean;
  /** The quarter the player has reached: 0 at the launch, 32 at the end. */
  quarter: number;
  /** The player's trades, in the order made. */
  trades: Trade[];
}

/** The equity investor's game. */
export interface InvestorSave {
  v: 2;
  seed: number;
  /** Which ready-made CLO the player bought, 0 to 4; null before the choice. */
  pick: number | null;
  /**
   * The quarter the player has reached: 0 to 32, or later once the deal has
   * been reset, up to the deal's end.
   */
  quarter: number;
  /** The equity's decisions, in the order made. */
  actions: EquityAction[];
}

/** `hashSeed` keeps 32 bits of a seed, so larger seeds would repeat games. */
const MAX_SEED = 2 ** 32 - 1;
/**
 * The most trades a save may hold. Selling the whole pool and buying
 * another in every one of the 16 quarters takes 1,600. A page must refuse
 * a trade past this number: a save holding more would not load again.
 */
export const MAX_TRADES = 2000;

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
/** A whole number from `min` to `max`. */
const isWhole = (x: unknown, min: number, max: number): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const isSeed = (x: unknown): x is number => isWhole(x, 0, MAX_SEED);
const isFee = (x: unknown, range: { min: number; max: number }): x is number =>
  typeof x === 'number' && x >= range.min && x <= range.max;

/** One trade, in a quarter from 1 to `last`, of a loan the game has. */
function parseTrade(
  x: unknown,
  last: number,
  loanIds: Set<string>,
): Trade | null {
  if (!isObject(x)) return null;
  const { quarter, side, loanId } = x;
  if (!isWhole(quarter, 1, last)) return null;
  if (side !== 'buy' && side !== 'sell') return null;
  if (typeof loanId !== 'string' || !loanIds.has(loanId)) return null;
  return { quarter, side, loanId };
}

/**
 * The saved manager's game, or null when `raw` is not one. Beyond the
 * shape, the save must describe a game the page could have reached:
 *
 * - The seed is a whole number from 0 to 2^32 - 1.
 * - The pool is at most 50 loans from this seed's launch menu, each once.
 * - Both fees are within `FEES`.
 * - Before the launch the quarter is 0 and there are no trades.
 * - A launched deal passed both launch checks: `poolError` finds nothing
 *   wrong with the pool, and equity buyers are projected at least 12% a
 *   year. `runDeal` would launch any pool, so this is the one place a
 *   save edited by hand is stopped.
 * - Each trade is a buy or a sell of one of this seed's loans, in a
 *   quarter from 1 to the quarter reached, and no later than 16. Whether
 *   the trade could be carried out is left to `runDeal`, which skips the
 *   ones the rules refuse.
 */
export function parseManagerSave(raw: unknown): ManagerSave | null {
  if (!isObject(raw) || raw.v !== 1) return null;
  const { seed, loanIds, seniorFee, subFee, launched, quarter, trades } = raw;
  if (!isSeed(seed)) return null;
  if (!isFee(seniorFee, FEES.senior) || !isFee(subFee, FEES.sub)) return null;
  if (typeof launched !== 'boolean') return null;
  if (!isWhole(quarter, 0, QUARTERS)) return null;
  // The lengths are checked before anything is read from the lists.
  if (!Array.isArray(loanIds) || loanIds.length > POOL_LOTS) return null;
  if (!Array.isArray(trades) || trades.length > MAX_TRADES) return null;
  if (!launched && (quarter !== 0 || trades.length > 0)) return null;

  const atLaunch = new Set(launchMenu(seed).map((h) => h.loan.id));
  const pool: string[] = [];
  for (const id of loanIds) {
    if (typeof id !== 'string' || !atLaunch.has(id)) return null;
    if (pool.includes(id)) return null;
    pool.push(id);
  }
  if (launched) {
    if (poolError(seed, pool) !== null) return null;
    const projected = projectEquityReturn(seed, pool, seniorFee, subFee);
    // Written this way round so that a return that is not a number fails.
    if (!(projected >= LAUNCH_HURDLE)) return null;
  }

  const everIssued = new Set(universe(seed).map((loan) => loan.id));
  const lastTrade = Math.min(quarter, REINVEST_QUARTERS);
  const made: Trade[] = [];
  for (const x of trades) {
    const trade = parseTrade(x, lastTrade, everIssued);
    if (!trade) return null;
    made.push(trade);
  }
  return {
    v: 1,
    seed,
    loanIds: pool,
    seniorFee,
    subFee,
    launched,
    quarter,
    trades: made,
  };
}

const KINDS: readonly EquityAction['kind'][] = ['call', 'refinance', 'reset'];

/**
 * The saved investor's game, or null when `raw` is not one the page could
 * have reached:
 *
 * - The seed is a whole number from 0 to 2^32 - 1, and the pick one of the
 *   five CLOs, or null before the choice, when the quarter is 0 and there
 *   are no decisions.
 * - Each decision is a call, a refinancing or a reset, after the non-call
 *   period and no later than the quarter reached, at most one a quarter, in
 *   order. There is at most one reset, and nothing after a call.
 * - The quarter is no later than the deal's end (`endOf`).
 * - Each decision was carried out: `runDeal` would have allowed it. This is
 *   the one place a save edited by hand is stopped, since `runDeal` skips a
 *   decision it refuses.
 *
 * A version 1 save, from before the equity could decide anything, loads
 * with no decisions.
 */
export function parseInvestorSave(raw: unknown): InvestorSave | null {
  if (!isObject(raw) || (raw.v !== 1 && raw.v !== 2)) return null;
  const { seed, pick, quarter } = raw;
  const actions = raw.v === 1 ? [] : raw.actions;
  if (!isSeed(seed)) return null;
  if (pick !== null && !isWhole(pick, 0, READY_MADE_COUNT - 1)) return null;
  if (!isWhole(quarter, 0, LONGEST)) return null;
  // The length is checked before anything is read from the list.
  if (!Array.isArray(actions) || actions.length > LONGEST) return null;
  if (pick === null && (quarter > 0 || actions.length > 0)) return null;

  const made: EquityAction[] = [];
  for (const x of actions) {
    if (!isObject(x)) return null;
    const { quarter: when, kind } = x;
    if (!KINDS.includes(kind as EquityAction['kind'])) return null;
    const last = made[made.length - 1];
    if (
      !isWhole(when, Math.max(NON_CALL + 1, (last?.quarter ?? 0) + 1), quarter)
    )
      return null;
    if (last?.kind === 'call') return null;
    if (kind === 'reset' && made.some((a) => a.kind === 'reset')) return null;
    made.push({ quarter: when, kind: kind as EquityAction['kind'] });
  }
  if (quarter > endOf(made)) return null;
  if (made.length > 0 && pick !== null) {
    const deal = readyMade(seed)[pick].input;
    const run = runDeal({ ...deal, seed, actions: made }, quarter);
    if (!made.every((a) => run.quarters[a.quarter]?.action === a.kind))
      return null;
  }
  return { v: 2, seed, pick, quarter, actions: made };
}

/** The seed of a new game: a random whole number from 0 to 2^32 - 1. */
export function newSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}
