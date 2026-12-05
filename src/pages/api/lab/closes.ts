import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { toTable, type Closes } from '@lib/lab/closes';
import { alignFactors, type DailyFactors } from '@lib/lab/kenfrench';
import { UNIVERSE } from '@lib/lab/universe';

// Public: every stored end-of-day close for the Lab's "Trade today's market"
// page, as { days, closes: { SYMBOL: [close or null per day] } }, plus the
// Fama-French daily factors on the same days (decimals, null where the
// library has not published yet) and the last factor day. The same for every
// visitor, so Vercel's CDN keeps it for an hour and visitors never reach the
// database or the price source. No table or no service key gives an empty
// table, and the page says prices are not set up.

const SYMBOLS = UNIVERSE.map((l) => l.symbol);

export const GET: APIRoute = async () => {
  const db = (() => {
    try {
      return getAdminClient();
    } catch {
      return null;
    }
  })();
  try {
    if (!db) throw new Error('no_service_key');
    const { data, error } = await db
      .from('lab_daily_closes')
      .select('day, closes')
      .order('day');
    if (error) throw error;
    const table = toTable(
      data.map((r) => ({ day: r.day, closes: r.closes as Closes })),
      SYMBOLS,
    );

    // Factors are optional: without them the page shows no factor alphas.
    let factors = null;
    let factorsThrough: string | null = null;
    const [rows, latest] = await Promise.all([
      db
        .from('lab_daily_factors')
        .select('day, factors')
        .gte('day', table.days[0] ?? '9999-12-31')
        .order('day'),
      db
        .from('lab_daily_factors')
        .select('day')
        .order('day', { ascending: false })
        .limit(1),
    ]);
    if (rows.error || latest.error) {
      console.error('[lab] factors_unavailable', rows.error ?? latest.error);
    } else {
      factorsThrough = latest.data[0]?.day ?? null;
      if (rows.data.length > 0) {
        factors = alignFactors(
          rows.data.map((r) => ({
            day: r.day,
            factors: r.factors as DailyFactors,
          })),
          table.days,
        );
      }
    }

    // An empty table is about to be filled by the cron; recheck soon.
    return json(
      { ...table, factors, factorsThrough },
      data.length > 0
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
