import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { toTable, type Closes } from '@lib/lab/closes';
import { UNIVERSE } from '@lib/lab/universe';

// Public: every stored end-of-day close for the Lab's "Trade today's market"
// page, as { days, closes: { SYMBOL: [close or null per day] } }. The same
// for every visitor, so Vercel's CDN keeps it for an hour and visitors never
// reach the database or the price source. No table or no service key gives
// an empty table, and the page says prices are not set up.

const SYMBOLS = UNIVERSE.map((l) => l.symbol);

export const GET: APIRoute = async () => {
  try {
    const { data, error } = await getAdminClient()
      .from('lab_daily_closes')
      .select('day, closes')
      .order('day');
    if (error) throw error;
    // An empty table is about to be filled by the cron; recheck soon.
    return json(
      toTable(
        data.map((r) => ({ day: r.day, closes: r.closes as Closes })),
        SYMBOLS,
      ),
      data.length > 0
        ? 'public, s-maxage=3600, stale-while-revalidate=86400'
        : 'public, s-maxage=60',
    );
  } catch (error) {
    console.error('[lab] closes_unavailable', error);
    return json({ days: [], closes: {} }, 'public, s-maxage=60');
  }
};

function json(payload: unknown, cache: string): Response {
  return new Response(JSON.stringify(payload), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cache,
    },
  });
}
