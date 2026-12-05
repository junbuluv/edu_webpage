import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { isUuid } from '@lib/workshop-policy';
import { newYorkDate } from '@lib/lab/closes';
import {
  newOrderError,
  parseStoredOrders,
  phaseOf,
  type StoredOrder,
} from '@lib/lab/contest';
import { challengeOf } from '@lib/lab/contest-standings';
import { loadContest } from '@lib/lab/lab-db';
import { advance, monthKey, revealUpTo } from '@lib/lab/replay-contest';
import data from '@lib/lab/replay.json';

// A student's moves in a history replay challenge (JSON from the challenge
// desk): place an order at the current month's prices, or move on one month
// or one year. The server holds the clock: it answers with the months
// revealed so far and nothing later, and with the real dates once the
// student reaches the last month.

const ASSETS = new Set(data.assets.map((a) => a.id));
const SIDES = new Set(['buy', 'sell', 'short', 'cover']);

export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user;
  if (!user) return json(401, { error: 'Sign in to play the challenge.' });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'The request could not be read.' });
  }
  const { contestId, action } = body;
  if (typeof contestId !== 'string' || !isUuid(contestId)) {
    return json(400, { error: 'Unknown challenge.' });
  }

  try {
    const contest = await loadContest(contestId);
    const challenge = contest ? challengeOf(contest) : null;
    if (!contest || !challenge) {
      return json(404, { error: 'That challenge does not exist.' });
    }
    if (phaseOf(contest, newYorkDate(new Date())) !== 'running') {
      return json(409, { error: 'The challenge is not open for play now.' });
    }
    const months = contest.replayMonths!;

    const db = getAdminClient();
    const { data: entry, error } = await db
      .from('lab_entries')
      .select('orders, updated_at, replay_progress')
      .eq('contest_id', contestId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (!entry) return json(403, { error: 'Join the challenge first.' });
    const orders = parseStoredOrders(entry.orders);
    if (!orders) throw new Error('unreadable_orders');
    let progress = entry.replay_progress;
    let nextOrders = orders;

    if (action === 'advance') {
      const step = advance(progress, months, Number(body.months));
      if ('error' in step) return json(422, { error: step.error });
      progress = step.progress;
    } else if (action === 'order') {
      const { asset, side, amount } = body;
      if (
        typeof asset !== 'string' ||
        !ASSETS.has(asset) ||
        typeof side !== 'string' ||
        !SIDES.has(side) ||
        typeof amount !== 'number' ||
        !Number.isFinite(amount) ||
        !(amount > 0) ||
        ((side === 'sell' || side === 'cover') && amount > 1)
      ) {
        return json(400, { error: 'The order is incomplete or out of range.' });
      }
      if (progress >= months) {
        return json(409, { error: 'You have reached the last month.' });
      }
      const base = {
        asset,
        placedAt: new Date().toISOString(),
        notBefore: monthKey(progress),
      };
      const order: StoredOrder =
        side === 'buy' || side === 'short'
          ? { ...base, side, dollars: Math.round(amount * 100) / 100 }
          : { ...base, side: side as 'sell' | 'cover', fraction: amount };
      const problem = newOrderError(
        {
          startsOn: monthKey(0),
          endsOn: monthKey(months),
          shortsAllowed: contest.shortsAllowed,
          closedAt: null,
        },
        revealUpTo(challenge, progress).market,
        orders,
        order,
      );
      if (problem) return json(422, { error: problem });
      nextOrders = [...orders, order];
    } else {
      return json(400, { error: 'Unknown action.' });
    }

    // Only if nothing else changed the entry since we read it.
    const { data: saved, error: saveError } = await db
      .from('lab_entries')
      .update({
        orders: nextOrders,
        replay_progress: progress,
        updated_at: new Date().toISOString(),
      })
      .eq('contest_id', contestId)
      .eq('user_id', user.id)
      .eq('updated_at', entry.updated_at)
      .select('contest_id');
    if (saveError) throw saveError;
    if (saved.length === 0) {
      return json(409, {
        error: 'Something else changed at the same moment. Try again.',
      });
    }

    const revealed = revealUpTo(challenge, progress);
    return json(200, {
      progress,
      orders: nextOrders,
      market: revealed.market,
      factors: revealed.factors,
      reveal:
        progress >= months ? { from: challenge.from, to: challenge.to } : null,
    });
  } catch (error) {
    console.error('[lab] replay_challenge_failed', error);
    return json(500, { error: 'That did not work. Try again.' });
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
