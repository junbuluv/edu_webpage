import type { APIRoute } from 'astro';
import { isStaff, type UserRole } from '@lib/roles';
import { logDisclosureSafe } from '@lib/audit';
import { isUuid } from '@lib/workshop-policy';
import { isCourseSlug } from '@lib/courses';
import { canManageClass } from '@lib/instructor/class-access';
import { csvCell } from '@lib/instructor/roster-export';
import { todayMarket } from '@lib/lab/closes';
import { standings } from '@lib/lab/contest';
import {
  loadContest,
  loadEntries,
  loadLabTable,
  studentNames,
} from '@lib/lab/lab-db';
import { BENCHMARK_SYMBOL } from '@lib/lab/universe';

// CSV of a contest's standings with students' names, for the class's
// instructor (or an admin). Audit-logged as export_student_data.

export const GET: APIRoute = async ({ request, locals, url }) => {
  const user = locals.user;
  const role = (locals.profile?.role ?? 'student') as UserRole;
  if (!user || !isStaff(role))
    return new Response('Forbidden', { status: 403 });
  const contestId = url.searchParams.get('contest') ?? '';
  if (!isUuid(contestId)) return new Response('Bad request', { status: 400 });

  try {
    const contest = await loadContest(contestId);
    if (
      !contest ||
      !isCourseSlug(contest.courseSlug) ||
      !(await canManageClass(
        user.id,
        contest.courseSlug,
        contest.semester,
        role,
      ))
    ) {
      return new Response('Forbidden', { status: 403 });
    }
    const [table, entries] = await Promise.all([
      loadLabTable(),
      loadEntries(contestId),
    ]);
    const rows = standings(
      contest,
      todayMarket(table),
      table.factors,
      BENCHMARK_SYMBOL,
      entries,
    );
    const names = await studentNames(
      contest,
      rows.map((r) => r.userId),
    );
    const num = (x: number | null, d: number) =>
      x === null ? '' : x.toFixed(d);
    const lines = [
      [
        'rank',
        'nickname',
        'name',
        'status',
        'value',
        'total_return',
        'return_vs_spy',
        'volatility',
        'sharpe',
        'max_drawdown',
        'alpha_3factor',
        't_alpha_3factor',
        'average_invested',
      ],
      ...rows.map((r) => [
        r.rank === null ? '' : String(r.rank),
        r.nickname,
        names.get(r.userId) ?? '',
        r.status,
        num(r.value, 2),
        num(r.totalReturn, 4),
        num(r.vsBenchmark, 4),
        num(r.volatility, 4),
        num(r.sharpe, 3),
        num(r.maxDrawdown, 4),
        num(r.alpha3, 4),
        num(r.tAlpha3, 2),
        num(r.invested, 3),
      ]),
    ].map((cells) => cells.map(csvCell).join(','));

    await logDisclosureSafe({
      actorId: user.id,
      actorRole: role as 'instructor' | 'admin',
      action: 'export_student_data',
      targetResource: contestId,
      metadata: { kind: 'lab_contest_standings', rows: rows.length },
      request,
    });
    return new Response(lines.join('\r\n') + '\r\n', {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="contest-${contestId}.csv"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('[lab] contest_export_failed', error);
    return new Response('The export failed. Try again.', { status: 500 });
  }
};
