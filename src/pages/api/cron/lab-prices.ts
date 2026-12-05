import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { newYorkDate, type Closes } from '@lib/lab/closes';
import { fetchDay, fetchSplits, massiveKey } from '@lib/lab/massive';
import { UNIVERSE } from '@lib/lab/universe';
import { updatePrices } from '@lib/lab/update';

// Daily (vercel.json, 06:30 UTC Tuesday to Saturday, after the previous
// trading day's prices come out at midnight New York time): store the Lab's
// end-of-day closes in lab_daily_closes. At most 8 days a run, 13 s apart to
// stay under the free tier's 5 calls a minute; a fresh table fills its last
// 20 weekdays over a few runs.

const PAUSE_MS = 13_000;

export const GET: APIRoute = async ({ request }) => {
  const secret = import.meta.env.CRON_SECRET;
  if (
    !secret ||
    secret.length < 16 ||
    request.headers.get('authorization') !== `Bearer ${secret}`
  ) {
    return json({ ok: false }, 401);
  }
  const key = massiveKey();
  if (!key) return json({ ok: false, reason: 'not_configured' }, 200);

  const db = getAdminClient();
  const table = () => db.from('lab_daily_closes');
  const result = await updatePrices(
    {
      today: newYorkDate(new Date()),
      lastDay: async () => {
        const { data, error } = await table()
          .select('day')
          .order('day', { ascending: false })
          .limit(1);
        if (error) throw new Error(`db_${error.code}`);
        return data[0]?.day ?? null;
      },
      fetchDay: (day) => fetchDay(day, key),
      fetchSplits: (from, to) => fetchSplits(from, to, key),
      rowsBefore: async (day) => {
        const { data, error } = await table()
          .select('day, closes')
          .lt('day', day);
        if (error) throw new Error(`db_${error.code}`);
        return data.map((r) => ({ day: r.day, closes: r.closes as Closes }));
      },
      saveRows: async (rows) => {
        const { error } = await table().upsert(
          rows.map((r) => ({
            day: r.day,
            closes: r.closes,
            fetched_at: new Date().toISOString(),
          })),
        );
        if (error) throw new Error(`db_${error.code}`);
      },
      deleteBefore: async (day) => {
        const { error } = await table().delete().lt('day', day);
        if (error) throw new Error(`db_${error.code}`);
      },
      pause: () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)),
    },
    new Set(UNIVERSE.map((l) => l.symbol)),
  );
  if (!result.ok) console.error('[lab] price_update_failed', result);
  return json(result, result.ok ? 200 : 500);
};

function json(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
