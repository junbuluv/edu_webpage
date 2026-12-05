import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { addDays, newYorkDate } from '@lib/lab/closes';
import { DAILY_FILES, KEN_FRENCH_FTP, mergeDaily } from '@lib/lab/kenfrench';
import { readZip } from '@lib/lab/zip';

// Weekly (vercel.json, Mondays 08:00 UTC): download the Ken French Data
// Library's daily 3-factor and 5-factor files and store the last 400 days in
// lab_daily_factors, for the Lab's today's-market factor alphas. The library
// updates about monthly and a couple of months late; re-storing the whole
// window each week picks up its revisions. The project owner cleared storing
// and serving these daily series with credit (2026-12-05).

const KEEP_DAYS = 400;

async function csvFrom(file: string): Promise<string> {
  const res = await fetch(KEN_FRENCH_FTP + file, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`ken_french_http_${res.status}`);
  const [entry] = readZip(new Uint8Array(await res.arrayBuffer()));
  if (!entry) throw new Error('ken_french_empty_zip');
  return new TextDecoder().decode(entry.data);
}

export const GET: APIRoute = async ({ request }) => {
  const secret = import.meta.env.CRON_SECRET;
  if (
    !secret ||
    secret.length < 16 ||
    request.headers.get('authorization') !== `Bearer ${secret}`
  ) {
    return json({ ok: false }, 401);
  }

  try {
    const from = addDays(newYorkDate(new Date()), -KEEP_DAYS);
    const rows = mergeDaily(
      await csvFrom(DAILY_FILES.three),
      await csvFrom(DAILY_FILES.five),
      from,
    );
    const table = getAdminClient().from('lab_daily_factors');
    if (rows.length > 0) {
      const now = new Date().toISOString();
      const { error } = await table.upsert(
        rows.map((r) => ({ day: r.day, factors: r.factors, fetched_at: now })),
      );
      if (error) throw new Error(`db_${error.code}`);
    }
    const { error } = await table.delete().lt('day', from);
    if (error) throw new Error(`db_${error.code}`);
    return json(
      { ok: true, stored: rows.length, through: rows.at(-1)?.day ?? null },
      200,
    );
  } catch (error) {
    console.error('[lab] factor_update_failed', error);
    const reason = error instanceof Error ? error.message : String(error);
    return json({ ok: false, error: reason }, 500);
  }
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
