// End-of-day prices from Massive (formerly Polygon.io) for the Lab's "Trade
// today's market" page. Server only: the key never reaches a browser.
//
// Licence: the free "Stocks Basic" tier is for individual use, and showing
// its prices on a public site goes beyond that. The project owner chose it
// knowingly on 2026-12-05 for zero cost. To stop, remove MASSIVE_API_KEY:
// the cron then fetches nothing and the page says prices are not set up.

const BASE = 'https://api.massive.com';

export function massiveKey(): string | null {
  return import.meta.env.MASSIVE_API_KEY || null;
}

async function get(
  path: string,
  params: Record<string, string>,
  key: string,
): Promise<unknown> {
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('apiKey', key);
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  // 403 before midnight New York time (the day is not out yet), 429 when
  // over the free tier's 5 calls a minute: stop and let the next run retry.
  if (!res.ok) throw new Error(`massive_http_${res.status}`);
  return res.json();
}

/** Every US stock's daily bar for one day, closes as traded that day. */
export function fetchDay(day: string, key: string): Promise<unknown> {
  return get(
    `/v2/aggs/grouped/locale/us/market/stocks/${day}`,
    { adjusted: 'false' },
    key,
  );
}

/** Splits that took effect between two days, inclusive. */
export function fetchSplits(
  from: string,
  to: string,
  key: string,
): Promise<unknown> {
  return get(
    '/stocks/v1/splits',
    { 'execution_date.gte': from, 'execution_date.lte': to, limit: '5000' },
    key,
  );
}
