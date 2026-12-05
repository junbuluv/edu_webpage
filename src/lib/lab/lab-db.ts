// Server-only database reads for the Finance Lab's today's-market prices and
// class contests, through the service-role client (the Lab tables have no
// client policies). Pages and routes call these; the rules live in the pure
// modules beside it.
import { getAdminClient } from '@lib/supabase/admin';
import { toTable, type Closes, type PriceTable } from '@lib/lab/closes';
import { alignFactors, type DailyFactors } from '@lib/lab/kenfrench';
import type { FactorSeries } from '@lib/lab/factors';
import { UNIVERSE } from '@lib/lab/universe';
import {
  parseStoredOrders,
  type Contest,
  type StoredOrder,
} from '@lib/lab/contest';

export type LabTable = PriceTable & {
  factors: FactorSeries | null;
  factorsThrough: string | null;
};

const SYMBOLS = UNIVERSE.map((l) => l.symbol);

/** Every stored close, plus the factors on those days; throws on DB errors. */
export async function loadLabTable(): Promise<LabTable> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('lab_daily_closes')
    .select('day, closes')
    .order('day');
  if (error) throw error;
  const table = toTable(
    data.map((r) => ({ day: r.day, closes: r.closes as Closes })),
    SYMBOLS,
  );

  // Factors are optional: without them the pages show no factor alphas.
  let factors: FactorSeries | null = null;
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
  return { ...table, factors, factorsThrough };
}

export interface ContestRow extends Contest {
  id: string;
  courseSlug: string;
  semester: string;
  title: string;
  kind: 'today' | 'replay';
  /** History replay only, never sent to a student before they finish. */
  replayStart: string | null;
  replayMonths: number | null;
}

const CONTEST_COLUMNS =
  'id, course_slug, semester, title, starts_on, ends_on, shorts_allowed, closed_at, kind, replay_start, replay_months';

function toContest(r: {
  id: string;
  course_slug: string;
  semester: string;
  title: string;
  starts_on: string;
  ends_on: string;
  shorts_allowed: boolean;
  closed_at: string | null;
  kind: string;
  replay_start: string | null;
  replay_months: number | null;
}): ContestRow {
  return {
    id: r.id,
    courseSlug: r.course_slug,
    semester: r.semester,
    title: r.title,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    shortsAllowed: r.shorts_allowed,
    closedAt: r.closed_at,
    kind: r.kind === 'replay' ? 'replay' : 'today',
    replayStart: r.replay_start,
    replayMonths: r.replay_months,
  };
}

export async function loadContest(id: string): Promise<ContestRow | null> {
  const { data, error } = await getAdminClient()
    .from('lab_contests')
    .select(CONTEST_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data ? toContest(data) : null;
}

/** Contests for any of these classes, newest start first. */
export async function loadContestsFor(
  classes: { course: string; semester: string }[],
): Promise<ContestRow[]> {
  if (classes.length === 0) return [];
  const { data, error } = await getAdminClient()
    .from('lab_contests')
    .select(CONTEST_COLUMNS)
    .in('course_slug', [...new Set(classes.map((c) => c.course))])
    .in('semester', [...new Set(classes.map((c) => c.semester))])
    .order('starts_on', { ascending: false });
  if (error) throw error;
  return data
    .map(toContest)
    .filter((c) =>
      classes.some(
        (k) => k.course === c.courseSlug && k.semester === c.semester,
      ),
    );
}

/** The user's enrolled classes (course and semester). */
export async function enrolledClasses(
  userId: string,
): Promise<{ course: string; semester: string }[]> {
  const { data, error } = await getAdminClient()
    .from('enrollments')
    .select('course_slug, semester')
    .eq('user_id', userId);
  if (error) throw error;
  return data.map((r) => ({ course: r.course_slug, semester: r.semester }));
}

export interface EntryRow {
  userId: string;
  nickname: string;
  orders: StoredOrder[];
  updatedAt: string;
  /** History replay: months revealed so far. */
  progress: number;
}

/** Every entry of a contest; an entry with unreadable orders counts as empty. */
export async function loadEntries(contestId: string): Promise<EntryRow[]> {
  const { data, error } = await getAdminClient()
    .from('lab_entries')
    .select('user_id, nickname, orders, updated_at, replay_progress')
    .eq('contest_id', contestId);
  if (error) throw error;
  return data.map((r) => ({
    userId: r.user_id,
    nickname: r.nickname,
    orders: parseStoredOrders(r.orders) ?? [],
    updatedAt: r.updated_at,
    progress: r.replay_progress,
  }));
}

/** Names for the instructor's view: roster name, else display name. */
export async function studentNames(
  contest: ContestRow,
  userIds: string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;
  const db = getAdminClient();
  const [roster, profiles] = await Promise.all([
    db
      .from('enrollments')
      .select('user_id, student_name')
      .eq('course_slug', contest.courseSlug)
      .eq('semester', contest.semester)
      .in('user_id', userIds),
    db.from('profiles').select('id, display_name').in('id', userIds),
  ]);
  for (const p of profiles.data ?? []) {
    if (p.display_name) names.set(p.id, p.display_name);
  }
  for (const r of roster.data ?? []) {
    if (r.student_name) names.set(r.user_id, r.student_name);
  }
  return names;
}
