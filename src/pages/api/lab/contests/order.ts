import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { isUuid } from '@lib/workshop-policy';
import { newYorkDate, todayMarket } from '@lib/lab/closes';
import {
  newOrderError,
  notBeforeDay,
  parseStoredOrders,
  phaseOf,
  type StoredOrder,
} from '@lib/lab/contest';
import { loadContest, loadLabTable } from '@lib/lab/lab-db';
import { UNIVERSE } from '@lib/lab/universe';

// Place an order in a class contest (JSON from the contest desk). The server
// checks it against the entry's book with the trading engine and stores it;
// it fills at the first close after now. Answers { orders } with the whole
// order log, or { error } with a sentence for the student.

const SYMBOLS = new Set(UNIVERSE.map((l) => l.symbol));
const SIDES = new Set(['buy', 'sell', 'short', 'cover']);

export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user;
  if (!user) return json(401, { error: 'Sign in to trade in a contest.' });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'The order could not be read.' });
  }
  const { contestId, asset, side, amount } = body;
  if (
    typeof contestId !== 'string' ||
    !isUuid(contestId) ||
    typeof asset !== 'string' ||
    !SYMBOLS.has(asset) ||
    typeof side !== 'string' ||
    !SIDES.has(side) ||
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    !(amount > 0) ||
    ((side === 'sell' || side === 'cover') && amount > 1)
  ) {
    return json(400, { error: 'The order is incomplete or out of range.' });
  }

  try {
    const contest = await loadContest(contestId);
    if (!contest) return json(404, { error: 'That contest does not exist.' });
    if (contest.kind !== 'today') {
      return json(409, { error: 'Use the challenge desk for this contest.' });
    }
    const now = new Date();
    if (phaseOf(contest, newYorkDate(now)) === 'ended') {
      return json(409, { error: 'This contest has ended.' });
    }

    const db = getAdminClient();
    const { data: entry, error } = await db
      .from('lab_entries')
      .select('orders, updated_at')
      .eq('contest_id', contestId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (!entry) return json(403, { error: 'Join the contest first.' });
    const orders = parseStoredOrders(entry.orders);
    if (!orders) throw new Error('unreadable_orders');

    const placed = notBeforeDay(now);
    const base = {
      asset,
      placedAt: now.toISOString(),
      notBefore: placed < contest.startsOn ? contest.startsOn : placed,
    };
    const order: StoredOrder =
      side === 'buy' || side === 'short'
        ? { ...base, side, dollars: Math.round(amount * 100) / 100 }
        : { ...base, side: side as 'sell' | 'cover', fraction: amount };

    const problem = newOrderError(
      contest,
      todayMarket(await loadLabTable()),
      orders,
      order,
    );
    if (problem) return json(422, { error: problem });

    // Only if no other order landed since we read the entry.
    const next = [...orders, order];
    const { data: saved, error: saveError } = await db
      .from('lab_entries')
      .update({ orders: next, updated_at: now.toISOString() })
      .eq('contest_id', contestId)
      .eq('user_id', user.id)
      .eq('updated_at', entry.updated_at)
      .select('contest_id');
    if (saveError) throw saveError;
    if (saved.length === 0) {
      return json(409, {
        error: 'Another order was saved at the same moment. Try again.',
      });
    }
    return json(200, { orders: next, notBefore: order.notBefore });
  } catch (error) {
    console.error('[lab] contest_order_failed', error);
    return json(500, { error: 'The order could not be saved. Try again.' });
  }
};

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
