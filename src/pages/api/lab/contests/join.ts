import type { APIRoute } from 'astro';
import { getAdminClient } from '@lib/supabase/admin';
import { isUuid } from '@lib/workshop-policy';
import { newYorkDate } from '@lib/lab/closes';
import { joinError, nicknameError, type MessageCode } from '@lib/lab/contest';
import { enrolledClasses, loadContest } from '@lib/lab/lab-db';

// Join a class contest with a nickname (form post from /lab/contests). Only
// students enrolled in the contest's class, through its start day. Redirects
// back to the page with ?ok= or ?error= (convention #16).

export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user;
  if (!user) return redirect('/lab/contests', 'failed');
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect('/lab/contests', 'invalid_input');
  }
  const contestId = String(form.get('contest_id') ?? '');
  const nickname = String(form.get('nickname') ?? '');
  if (!isUuid(contestId)) return redirect('/lab/contests', 'invalid_input');

  try {
    const contest = await loadContest(contestId);
    if (!contest) return redirect('/lab/contests', 'not_found');
    const enrolled = (await enrolledClasses(user.id)).some(
      (k) => k.course === contest.courseSlug && k.semester === contest.semester,
    );
    const problem =
      joinError(contest, newYorkDate(new Date()), enrolled) ??
      nicknameError(nickname);
    if (problem) return redirect('/lab/contests', problem);

    const { error } = await getAdminClient()
      .from('lab_entries')
      .insert({ contest_id: contestId, user_id: user.id, nickname });
    if (error) {
      // 23505: the primary key (already joined) or the nickname index.
      if (error.code === '23505') {
        return redirect(
          '/lab/contests',
          error.message.includes('nickname')
            ? 'nickname_taken'
            : 'already_joined',
        );
      }
      throw error;
    }
    return redirect(`/lab/contests/${contestId}`, null, 'joined');
  } catch (error) {
    console.error('[lab] contest_join_failed', error);
    return redirect('/lab/contests', 'failed');
  }
};

function redirect(
  path: string,
  error: MessageCode | null,
  ok?: string,
): Response {
  const query = error ? `?error=${error}` : ok ? `?ok=${ok}` : '';
  return new Response(null, {
    status: 303,
    headers: { location: path + query, 'cache-control': 'no-store' },
  });
}
