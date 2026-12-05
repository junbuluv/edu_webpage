import type { APIRoute } from 'astro';
import { loadLabTable } from '@lib/lab/lab-db';

// Public: every stored end-of-day close for the Lab's "Trade today's market"
// page, as { days, closes: { SYMBOL: [close or null per day] } }, plus the
// Fama-French daily factors on the same days (decimals, null where the
// library has not published yet) and the last factor day. The same for every
// visitor, so Vercel's CDN keeps it for an hour and visitors never reach the
// database or the price source. No table or no service key gives an empty
// table, and the page says prices are not set up.

export const GET: APIRoute = async () => {
  try {
    const table = await loadLabTable();
    // An empty table is about to be filled by the cron; recheck soon.
    return json(
      table,
      table.days.length > 0
        ? 'public, s-maxage=3600, stale-while-revalidate=86400'
        : 'public, s-maxage=60',
    );
  } catch (error) {
    console.error('[lab] closes_unavailable', error);
    return json(
      { days: [], closes: {}, factors: null, factorsThrough: null },
      'public, s-maxage=60',
    );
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
