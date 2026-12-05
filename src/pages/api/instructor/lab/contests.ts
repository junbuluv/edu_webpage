import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { isStaff, type UserRole } from '@lib/roles';
import { logDisclosureSafe } from '@lib/audit';
import { isUuid } from '@lib/workshop-policy';
import { isCourseSlug } from '@lib/courses';
import { canManageClass } from '@lib/instructor/class-access';
import { newYorkDate } from '@lib/lab/closes';
import { contestFormError, type MessageCode } from '@lib/lab/contest';
import { loadContest } from '@lib/lab/lab-db';
import { challengeError } from '@lib/lab/replay-contest';
import type { ReplayData } from '@lib/lab/replay';
import replayData from '@lib/lab/replay.json';

// Create or close a Finance Lab class contest (form post from
// /instructor/lab). Gate order: signed in, staff, valid fields, then
// canManageClass for the contest's class (admin, or an active teaching
// assignment). Audit-logged as manage_lab_contest.

const PAGE = '/instructor/lab';

export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user;
  const role = (locals.profile?.role ?? 'student') as UserRole;
  if (!user || !isStaff(role)) return redirect('forbidden');
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect('invalid_input');
  }
  const action = String(form.get('action') ?? '');
  const db = getAdminClient();

  try {
    if (action === 'create') {
      const course = String(form.get('course') ?? '');
      const semester = String(form.get('semester') ?? '');
      const title = String(form.get('title') ?? '').trim();
      const startsOn = String(form.get('starts_on') ?? '');
      const endsOn = String(form.get('ends_on') ?? '');
      const shorts = form.get('shorts_allowed') === 'on';
      const kind = form.get('kind') === 'replay' ? 'replay' : 'today';
      const replayStart =
        kind === 'replay'
          ? `${String(form.get('replay_year') ?? '')}-${String(form.get('replay_month') ?? '')}`
          : null;
      const replayMonths =
        kind === 'replay' ? Number(form.get('replay_months') ?? '') : null;
      if (!isCourseSlug(course) || !/^[a-z]+-\d{4}$/.test(semester)) {
        return redirect('invalid_input');
      }
      const problem = contestFormError(
        title,
        startsOn,
        endsOn,
        newYorkDate(new Date()),
      );
      if (problem) return redirect(problem);
      if (
        kind === 'replay' &&
        challengeError(replayData as ReplayData, replayStart!, replayMonths!)
      ) {
        return redirect('replay_period');
      }
      if (!(await canManageClass(user.id, course, semester, role))) {
        return redirect('forbidden');
      }
      const { data, error } = await db
        .from('lab_contests')
        .insert({
          course_slug: course,
          semester,
          title,
          starts_on: startsOn,
          ends_on: endsOn,
          shorts_allowed: shorts,
          created_by: user.id,
          kind,
          replay_start: replayStart,
          replay_months: replayMonths,
        })
        .select('id')
        .single();
      if (error) throw error;
      await logDisclosureSafe({
        actorId: user.id,
        actorRole: role as 'instructor' | 'admin',
        action: 'manage_lab_contest',
        targetResource: data.id,
        metadata: {
          op: 'create',
          course,
          semester,
          startsOn,
          endsOn,
          shorts,
          kind,
          replayStart,
          replayMonths,
        },
        request,
      });
      return redirect(null, 'created');
    }

    if (action === 'close') {
      const contestId = String(form.get('contest_id') ?? '');
      if (!isUuid(contestId)) return redirect('invalid_input');
      const contest = await loadContest(contestId);
      if (!contest) return redirect('not_found');
      if (
        !isCourseSlug(contest.courseSlug) ||
        !(await canManageClass(
          user.id,
          contest.courseSlug,
          contest.semester,
          role,
        ))
      ) {
        return redirect('forbidden');
      }
      const { error } = await db
        .from('lab_contests')
        .update({ closed_at: new Date().toISOString() })
        .eq('id', contestId)
        .is('closed_at', null);
      if (error) throw error;
      await logDisclosureSafe({
        actorId: user.id,
        actorRole: role as 'instructor' | 'admin',
        action: 'manage_lab_contest',
        targetResource: contestId,
        metadata: { op: 'close' },
        request,
      });
      return redirect(null, 'closed');
    }
    return redirect('invalid_input');
  } catch (error) {
    console.error('[lab] contest_manage_failed', error);
    return redirect('failed');
  }
};

function redirect(error: MessageCode | null, ok?: string): Response {
  const query = error ? `?error=${error}` : ok ? `?ok=${ok}` : '';
  return new Response(null, {
    status: 303,
    headers: { location: PAGE + query, 'cache-control': 'no-store' },
  });
}
