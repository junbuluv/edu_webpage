# Project memory for Claude Code

This is **Baruch Finance Studio** (renamed from Baruch Econ & Finance Studio
on 2026-12-05; no economics labels remain), an interactive finance education
site for undergraduates. Lessons are MDX with embedded React-island simulations;
quizzes are JSON; progress + auth live in Supabase. Public repo at
<https://github.com/junbuluv/edu_webpage>.

## Stack at a glance

- **Astro 5** with `output: 'server'` and the **`@astrojs/vercel`** adapter
- **React 19** islands (Tailwind for styling, no shadcn-ui yet)
- **MDX** with `remark-math` + `rehype-katex` for inline/display math
- **Recharts** for charts
- **Supabase** (Postgres + auth + RLS) — see `supabase/schema.sql`
- **Node 22.x** required (matches Vercel and CI; enforced in `package.json#engines` and `.nvmrc`)

Path aliases in `tsconfig.json`: `@components/*`, `@layouts/*`, `@lib/*`, `@content/*`, `@/*`.

## Where things live

- Lessons: `src/content/lessons/<course>/<slug>.mdx`
- Case studies (2026-11-25): `src/content/cases/<course>/<slug>.mdx`, the
  `cases` collection in `config.ts`. A case works one real episode or company
  through with data and a simulation. Page `src/pages/cases/[...slug].astro`
  with `src/layouts/CaseLayout.astro`; listed in the "Case studies" block of
  `src/pages/fin-3610/index.astro`. A case is not a lesson: no progress
  tracking, no tutor, no place in the unit order. Its quiz is an ordinary quiz
  file that sets `caseSlug` instead of `lessonSlug`. Calculations and data
  live in `src/lib/cases/` (pure, alias-free, unit-tested); data files are
  built by `scripts/cases/*.ts` from downloads that are not committed.
  `src/lib/cases/content.test.ts` fails on a case whose lesson or quiz slug
  names no file, or whose optional `extensionOf` names no case
- Quizzes: `src/content/quizzes/<slug>.json`
- Finance Lab (2026-12-05; the label is "Finance Lab", the address stays
  `/lab`): public paper trading, linked in the header
  and the home hero next to the course. Not a course: no slug in
  `COURSE_SLUGS`, no sign-in, no progress tracking. Portfolios live only in
  the visitor's localStorage (`edu_web:lab_*`, parsed by
  `src/lib/lab/storage.ts`; bad data means a fresh start). `/lab/replay`
  trades Ken French monthly value-weighted portfolios (market, 10
  industries, 4 size/value corners) from July 1926; `src/lib/lab/replay.json`
  is built by `scripts/lab/replay-data.ts` from downloads that are not
  committed. `/lab/today` trades 87 US stocks and funds (`universe.ts`) at
  end-of-day closes from Massive's free tier, which is for individual use;
  the owner chose it knowingly, and removing `MASSIVE_API_KEY` turns it off.
  A daily cron (`/api/cron/lab-prices`) fills `lab_daily_closes` (one row
  per day, closes as JSON, rescaled for splits; ordering logic in the pure
  `update.ts`); `/api/lab/closes` serves it CDN-cached. The engine
  (`portfolio.ts`: buy dollars, sell a fraction, so a split never breaks a
  saved portfolio) and the statistics (`metrics.ts`, beta via
  `factors/ols.ts`) are pure and unit-tested; the shared UI is
  `src/components/lab/TradingDesk.tsx`. Short sales are an advanced option
  with broker-style margin rules in `portfolio.ts` (positions at most 2x
  equity; below 25% a margin call closes everything; zero equity closes the
  account). `factors.ts` fits 1-, 3- and 5-factor alphas for the portfolio
  and each holding: monthly factors come from `replay.json`, daily ones from
  `lab_daily_factors`, filled weekly by `/api/cron/lab-factors` from the Ken
  French daily zips (owner-cleared 2026-12-05 to store and serve with credit;
  the library runs about two months behind, so recent days have no factors).
  Class contests (`/lab/contests`, sign-in required; managed at
  `/instructor/lab`): an instructor with `canManageClass` opens a contest for
  a course and semester; enrolled students join with a nickname until the
  start day. Tables `lab_contests` and `lab_entries` have no client
  policies: every read and write goes through server routes
  (`src/lib/lab/lab-db.ts`, `/api/lab/contests/{join,order}`,
  `/api/instructor/lab/{contests,export}`). Orders are checked on the server
  with the engine and fill at the first close after they are placed
  (`notBeforeDay`); the board is recomputed from the order logs on each
  visit and ranks by Sharpe ratio after 10 trading days, only entries
  averaging at least 50% invested (pure `contest.ts`). Classmates see
  nicknames; the class's staff see names and export a CSV. Contests and
  entries are purged 365 days after the end (`purge_old_lab_entries`,
  disclosed in `/privacy`). The class review (`/lab/contests/<id>/review`,
  open to the class once the contest ends, to its staff any time) plots
  volatility and beta against return with the contest's security market
  line, counts entries that beat SPY, and ranks each Sharpe ratio against
  1,000 random 10-asset buy-and-hold portfolios, seeded by the contest id so
  every visit draws the same ones (pure `review.ts`; nicknames only).
  History replay challenges are contests of kind `replay`
  (`lab_contests.kind`, `replay_start` YYYY-MM, `replay_months` 12/24/36/60):
  the stretch of `replay.json` is masked to "Month 0 … Month N" with every
  price rebased to 100 (`replay-contest.ts`). The server holds the clock
  (`lab_entries.replay_progress`; `/api/lab/contests/replay` places orders
  and advances) and sends only the months a student has reached; the real
  dates appear at the last month. Classmates' results stay hidden from a
  student until they finish (`canSeeResults`); the board ranks finished
  entries by monthly Sharpe after 12 months. `contest-standings.ts` computes
  standings for both kinds for the page, the CSV and the review. Known limit:
  `replay.json` is public, so a student who writes code could find the dates.
  The Lab's pages share a tab bar (`src/components/lab/LabTabs.astro`):
  Paper trading (`/lab` and its tools, contests included) and CLO Investing.
  CLO Investing (`/lab/clo`, with the games `/lab/clo/manager` and
  `/lab/clo/investor`) is a two-role game run on a random economy: its
  logic is pure, seeded and unit-tested in `src/lib/clo/`, and each game is
  saved in localStorage (`edu_web:lab_clo_manager`,
  `edu_web:lab_clo_investor`) with no sign-in and no database. Default odds
  are derived from Moody's long-run averages; every other number is
  illustrative. In the investor game the student, as the equity, may call,
  refinance or reset the deal after an 8-quarter non-call period (actions
  in `runDeal`'s input, `options` on its result; design in
  `docs/superpowers/specs/2026-12-16-clo-equity-actions-design.md`). A reset
  runs a deal up to 63 quarters, so the economy, a seeded market for note
  spreads and the loan supply are drawn that far; the first 32 quarters of
  every game, and every name of a loan issued by quarter 16, are unchanged
  by that, so older saves replay the same
- Content schemas (frontmatter + quiz shape): `src/content/config.ts`
- Visualizations: `src/components/viz/`
- Quiz engine: `src/components/quiz/Quiz.tsx`. Grading is server-side:
  the island POSTs answers to `/api/quiz/grade` (pure `gradeQuiz()` in
  `src/lib/quiz/grade.ts`); pages render `toPublicQuestions()`
  (`src/lib/quiz/public.ts`), which strips answers before SSR. See
  convention #17
- Auth pages: `src/pages/auth/`, API routes under `src/pages/api/auth/`
- Middleware injects `Astro.locals.supabase` (nullable) and `Astro.locals.user`
- Supabase types: `src/lib/supabase/database.types.ts` — must include `Relationships: []` per table and `CompositeTypes: Record<string, never>` to match what `@supabase/supabase-js` 2.106+ expects (don't drop these fields when hand-editing)
- Workshops: content `src/content/workshops/<slug>.json`,
  schema gated by `courseEnum`; React island
  `src/components/workshop/StampInButton.tsx`; student page
  `src/pages/workshops/[slug].astro`; per-course indexes
  `src/pages/fin-3610/workshops.astro`; stamp API `src/pages/api/workshops/stamp.ts`
- Workshop visibility tiers (set by PR #69): course pages + per-course
  workshop list (`/{course}/workshops`) are public — titles, summaries,
  lesson links, question counts visible to guests. Open-window status
  (week / open|upcoming|closed) renders only for enrolled
  students + admins. Per-workshop detail (`/workshops/<slug>`) is still
  gated to signed-in users; stamp-in additionally requires enrolled +
  within geofence.
- Instructor management hub: `src/pages/instructor/{index,workshops}/...`;
  form-handler APIs `src/pages/api/instructor/workshops/{open,close}.ts`
- Instructor class management (PR #72): routes
  `src/pages/instructor/classes/{index,[course],import}.astro`; loaders
  `src/lib/instructor/class-roster.ts` (roster + per-student monitoring +
  at-risk flags + CSV export) and `roster-import.ts` (bulk CSV enrollment
  import with ownership gate); pure alias-free helpers
  `src/lib/progress-aggregate.ts` + `src/lib/instructor/roster-csv.ts` +
  `src/lib/instructor/roster-export.ts` (CSV export, formula-injection escape)
  (unit-tested — see "Verifying"); read-only audit-log viewer on
  `src/pages/admin/index.astro`. The low-scores at-risk rule uses the average
  **first-try** quiz score (`firstScoreByQuiz`), never the best: practice
  quizzes show the answers after each attempt, so a best score of 100% can
  hide a struggling student. The roster shows first / best and the attempt
  count
- Enrollment CRUD (PR #101): instructors/admins add/drop/edit individual
  students from the roster page (`/instructor/classes/<course>`). Gated
  POST handlers `src/pages/api/instructor/classes/{enroll,drop,update}.ts`
  (gate order: `!user` → `!isStaff` → `isCourseSlug`+required fields →
  `canManageClass`, i.e. admin or an active teaching assignment for that
  course and semester); pure unit-tested classifier
  `src/lib/instructor/enroll-classify.ts`. Add matches by email; drop/update
  take a hidden `user_id`. Existing rows keep their `instructor_id` (only new
  inserts set it). RosterTable has a staff-only "Manage" column
- Course archive (PRs #90–100): per-course `/{course}/archive` of prior-term
  materials (faceted browse + keyword search), gated to enrolled students +
  staff. Pure alias-free core `src/lib/archive/{types,build}.ts`
  (unit-tested); git+DB loader `load.ts`; access gates `access.ts`;
  service-role reads `db.ts`. Content is hybrid: git (lesson notes, quiz
  JSON) + DB tables `archive_papers`/`archive_quizzes`
  (RLS-locked, convention #6 service-role pattern). Instructor management UI
  under `src/pages/instructor/archive/{index,paper,quiz}`; file uploads
  land in the private `archive-papers` Supabase Storage bucket via gated
  signed URLs. Authored quizzes are server-graded through the git-or-DB
  resolver `src/lib/quiz/resolve.ts` (`loadGradableQuiz`)
- Course primitives: `src/lib/courses.ts` (slug tuple),
  `src/content/courses/<slug>.json` (metadata), `src/lib/dashboard.ts`
  (active-course resolution + per-course data loader),
  `src/components/course/CourseSwitcher.tsx` (global header dropdown, shown
  only when the catalog has more than one course; with one course the
  dashboard opens it in browse mode). FIN 3610 is the only course: ECO 1002
  (Introduction to Macroeconomics), its per-day workshop sections and its
  lecture videos were removed on 2026-11-25, from the app and from the
  database (the guarded "Retire ECO 1002" block near the top of `schema.sql`
  deletes the course's rows and drops the `section` columns, the
  `workshop_section` type and `archive_videos`; course CHECKs allow only
  `fin-3610`). To add a course: append its slug to `COURSE_SLUGS`, add the
  JSON file, and add the slug to every `course_slug in ('fin-3610')` list in
  `schema.sql`. Old ECO addresses `/lessons/eco-1002/…`,
  `/practice/eco-1002-…` and `/workshops/eco-1002-…` answer 301 to
  `/?from=eco-1002`, where the home page says the course is gone: the pure,
  unit-tested `src/lib/retired-routes.ts`, called near the top of
  `src/middleware.ts`. Each matches a page, which a redirect needs: on Vercel
  an address with no page reaches the server only through the build's
  catch-all route, which renders `src/pages/404.astro` (on request, so the
  header shows who is signed in) and forces status 404, so a middleware
  redirect there reaches the browser as a blank 404 (seen live on `/exams`,
  2026-11-26). So `/eco-1002/…` and `/macro`, which have no page, show the 404
  page (since 2026-11-26), and the middleware skips its sign-in and terms gates
  when `context.routePattern` is `/404`. The dev server runs middleware
  normally on every address, so a dev-only check misses this
- Roles: `student`, `instructor`, `admin` (the TA role was retired on
  2026-10-07). Helpers in `src/lib/roles.ts`: `isStaff` (instructor or admin),
  `isAdmin`, `roleLabel`; use them instead of inline equality checks. Staff
  can view every course (`canViewCourse`), but managing one (rosters,
  workshops, archive edits) also needs an admin-granted row in
  `teaching_assignments` for that course and semester: `canManageClass` /
  `hasActiveTeachingAssignment` in `src/lib/instructor/class-access.ts`,
  `instructorOwnsCourse` in `src/lib/archive/access.ts`. Admins bypass
  assignments; an instructor with none is effectively read-only (the old
  TA). `/admin` grants assignments and offboards departing staff, moving
  their rows to a successor before the role change (a trigger enforces it).
  Since 2026-12-06 an admin may also teach: the eight database functions
  that decide who can be a class's instructor (enrollment guards, roster
  import, `mutate_enrollment`, scope resolution, progress and quiz writes,
  the assignment-state guard) accept the instructor or admin role, and the
  role-change guard also stops a teaching admin being demoted to student
  without the hand-over (`supabase/tests/admin_teaching.sql`). Read
  policies that let an instructor see their own students stay
  instructor-only; admins read through their own policies
- Device cookie: `src/lib/device.ts` — middleware issues a short-lived
  `workshop_device_id` UUID cookie; workshop attendance stores only its HMAC
  for uniqueness, never the raw cookie or submitted coordinates
- Animation primitives: `src/lib/animation/useAnimatedValue.ts` (rAF
  tween honoring `prefers-reduced-motion`)
- MDX components in `src/components/mdx/`: `CompareScenarios`, `Figure`
  (static images with caption + source credit), `BarFigure` (Recharts wrapper
  for hand-curated tabular data)
- Lesson figures: `public/figures/<course>/<lesson-slug>/<name>.png`
  for committed images; `BarFigure` data lives inline in MDX
- Bond chart presets + URL state: `src/lib/bonds/{presets,url-state}.ts`
- Weekly attendance (PR #113): pure alias-free `src/lib/attendance-weekly.ts`
  builds a week-by-week matrix (`attended` / `missed` / `pending`)
  from the distinct `week_of` Mondays of non-cancelled
  `workshop_administrations`. There is no semester calendar; weeks exist only
  as those Mondays. Instructor side: per-week ✓/✗ columns in
  `RosterTable.astro` plus `week_<monday>` CSV columns. Student side: a
  "Workshop attendance" card on `/dashboard` (weekly chips + a stamp-in link
  when a window for their class is open now), loaded in `dashboard.ts` via
  the student's own RLS reads
- Signup roles + student ID (PR #120): the signup form asks student or
  lecturer and collects an 8-digit EMPLID from students. Choosing lecturer
  writes a **request** to `role_requests`, never a role — see
  convention #19. Pure logic: `src/lib/auth/signup-role.ts` (role +
  student-ID validation) and `src/lib/admin/role-decision.ts` (approve/deny
  classifier), both unit-tested. Admin queue on `/admin` with handler
  `src/pages/api/admin/role-request.ts`; pending users see a banner on
  `/dashboard`. Student IDs are stored only as `profiles.student_id_hmac`
  (convention #9), excluded from the `authenticated` column grant, and
  uniquely indexed
- Account password change (PR #115): `/account/password` (linked from the
  dashboard Account section) requires the current password, verified by
  re-authenticating before `updateUser`. `/auth/reset` is reserved for
  recovery-link sessions, detected via the JWT `amr` claim in
  `src/lib/auth/session-amr.ts` (fails open when the claim is unreadable so
  a genuine recovery user is never stranded)
- Terms version: `CURRENT_TERMS_VERSION` in `src/lib/auth/terms.ts` (now
  `2026-10-07`). Accepting the terms also acknowledges the Privacy Policy, so
  bump it whenever `/terms` or `/privacy` gets a newer `lastUpdated`;
  `terms.test.ts` fails otherwise. A bump sends every signed-in account
  through `/account/terms` once (API calls answer 428 until then; the tutor
  explains this)
- Breached-password check (2026-10-07): signup, `/account/password`, and
  `/auth/reset` call `checkPwned` (`src/lib/auth/pwned.ts`, unit-tested): a
  k-anonymity lookup in the Pwned Passwords range API (only a 5-character
  SHA-1 prefix leaves the server, with `Add-Padding`), 2.5 s timeout, fails
  open. It exists because Supabase's own leaked-password protection is
  Pro-plan only and the org is on Free; if the org upgrades, turn that on
  too (it also covers direct `/auth/v1` calls)
- Cross-device email confirmation (PR #118): `src/pages/auth/confirm.ts`
  validates `?token_hash=&type=` with `verifyOtp`, entirely server-side, so
  confirmation and reset links work from any device. `/auth/callback` (PKCE
  `?code=`) remains for legacy links but only completes in the browser that
  started the flow — see the Supabase gotchas section for the email
  templates this requires
- Operational email: `src/lib/email/notify.ts` posts to the Resend REST API
  (`RESEND_API_KEY`) and is fail-open — used to alert admins of a staff
  access request. Auth email (confirmation, reset) does **not** go through
  this; Supabase sends it via its own SMTP settings
- Theme tokens (Baruch Blue): colors are CSS custom properties in
  `src/styles/global.css` `:root`, stored as RGB channels. `tailwind.config.mjs`
  maps `ink`, `ink-muted`, `heading`, `accent` (`-strong`, `-soft`), `brand`
  (`-sky`, `-sky-soft`, `-mist`) and `slate-50`…`slate-400` onto them, so
  `slate-50`…`400` render Baruch's warm Pearl/Dove neutrals by design.
  `src/lib/theme/theme-tokens.test.ts` fails if a token edit breaks WCAG AA or
  drifts from Baruch's official colors. Fonts are self-hosted Figtree and
  JetBrains Mono (Fontsource). Design: `docs/superpowers/specs/2026-09-27-baruch-blue-theme-design.md`
  Charts use `var(--chart-1)`…`var(--chart-4)` (Midtown Blue, Tangerine,
  Okabe-Ito green and purple), `--chart-3-soft`,
  `--chart-grid`, `--chart-ref`, and `--chart-ink`. Chart text is ink, never
  a series color: `global.css` sets Recharts legend, tooltip, and label text
  to ink (axis ticks keep Recharts' `#666`, 5.74:1).
  BarFigure `color` takes `'chart-1'`…`'chart-4'` (or hex).
  `src/lib/theme/no-hardcoded-colors.test.ts` rejects hex literals in
  `src/components`.
- Lesson tutor (2026-10-05): coach-mode chat on lesson pages for enrolled
  students + staff of courses with `tutor: true` in
  `src/content/courses/<slug>.json` (FIN 3610). Island
  `src/components/tutor/TutorPanel.tsx` (mounted in `LessonLayout.astro`);
  endpoint `src/pages/api/tutor/chat.ts` (AI SDK 7 via Vercel AI Gateway,
  key `AI_GATEWAY_API_KEY`; unset = tutor off); pure alias-free helpers in
  `src/lib/tutor/` (request parsing, lesson-to-text, which turns `BarFigure`
  data into small tables, coach prompt, math delimiters, error codes, eval
  scoring; unit-tested). Daily cap of 40 per
  rolling 24 hours via the service-role RPC `consume_tutor_quota` (every
  attempt counts, failed ones included; never add refunds, which let a client
  turn deliberate failures into free calls); usage rows in `tutor_messages`
  hold no message text. Model chosen with
  `scripts/tutor-eval.ts` (default `openai/gpt-5-mini` at effort `low`, chosen
  2026-10-06; the AI Gateway free tier allows only 5 requests a minute across
  the team, so buy credits before students use it; `--course <slug>
--coaching-only` screens one course's coaching); its reports go to the gitignored
  `quality_reports/tutor-eval/` (transcripts can contain quiz answers; never
  commit them). `/privacy` discloses the tutor (Vercel AI Gateway to OpenAI,
  usage rows purged after 365 days); `src/lib/privacy/disclosure.test.ts`
  fails if the notice stops naming the processors or its retention periods
  drift from the purge jobs in `schema.sql`, so update `/privacy` together
  with any new processor or retention job

## Repository workflow

Branch protection is **active** on `main` (Repository Rulesets, free-tier
public-repo path):

- All changes go through a PR. Direct `git push origin main` is rejected.
- CI's `verify` job (typecheck + build) and `design-detect` job must pass
  before merge.
- PR branch must be up-to-date with `main` before merge (`strict`).
- Conversation threads must be resolved.
- Force pushes and branch deletions are blocked.
- Required approvals: **0** today (solo dev can self-merge). Bump to 1 once
  a second person is in the repo — see "When teammates join" in
  `CONTRIBUTING.md`.

CI config: `.github/workflows/ci.yml`. Four jobs:

- **`verify`** (typecheck + build) — **required** by branch protection.
  Status check name in sync with the ruleset.
- **`schema-roundtrip`** — applies `supabase/schema.sql` twice against a
  stock Postgres 15 service container with a minimal `auth` stub (roles,
  `auth.users`, and `auth.uid()`). Catches idempotency regressions
  (drop/create policy name mismatches, ALTER TYPE + use-in-same-txn). It then
  runs the RLS suites (`supabase/tests/security_hardening_rls.sql` and
  `lesson_tutor_rls.sql`); both count rows, so they need a database with no
  other fixtures. `admin_teaching.sql` runs after them inside a transaction
  that rolls back. Step "Check privilege hygiene"
  (`supabase/tests/privilege_hygiene.sql`) fails if any public table is left
  to default privileges (anon holds anything, authenticated holds a
  table-level write or DDL privilege, or `service_role` cannot read) or a
  retired object is back (a retired function, a `section` column,
  `archive_videos`); the auth stub copies the legacy Supabase defaults on
  purpose so this bites in CI. Step "Rehearse removing ECO 1002" rehearses
  that one-off removal the way production met it, then reruns every suite: it
  builds a second database from
  `supabase/tests/fixtures/pre_eco_removal_schema.sql` (the schema production
  had before 2026-11-25: two courses, per-day `section` columns,
  `archive_videos`), seeds ECO and FIN rows (`eco_removal_setup.sql`), applies
  `schema.sql` twice, and checks what went and what stayed
  (`eco_removal_check.sql`). That fixture is a historical snapshot, so never
  "update" it to match the current schema. `schema.sql` is only expected to
  upgrade a database at the pre-removal schema or newer, with no `'ta'` value
  in `user_role` (the block that rebuilt that type, and its rehearsal, were
  deleted on 2026-11-25 after production had run it).

  Currently **advisory**, not blocking — flip to required in the ruleset when
  ready by adding `schema-roundtrip` to `required_status_checks`. Traps this
  job has already sprung:
  - **Don't pin a commit SHA that lives on a feature branch.** An upgrade
    test used to `git show <sha>:supabase/schema.sql`; rebasing that branch
    before merge orphaned the commit and CI died with exit 128. A "before"
    schema is vendored as a file under `supabase/tests/fixtures/` instead.
  - **Don't write date-dependent fixtures.** A workshop fixture once passed
    only on Tuesdays. A window that must be open "now" uses
    `schedule_version = 1`: version 2 derives `week_of` from `opens_at`, and
    an `opens_at` an hour in the past falls in the previous week for the
    first hour of each Monday.
  - **Upgrade blocks must survive missing tables.** A fresh database reaches
    the guarded blocks at the top of `schema.sql` with no tables at all. Put
    statements that touch a table inside a nested
    `if to_regclass('public.<table>') is not null then … end if;`. PL/pgSQL
    plans a whole IF condition at once, so joining the `to_regclass` check
    and an `exists (select … from <table>)` with `and` in one condition still
    fails on a missing table.
  - **A one-course suite still needs two classes.** The RLS suite tells
    classes apart by instructor and semester (`fall-2026` and `fall-2025`
    stand in for what used to be two courses). Rules keyed on the course
    alone cannot be isolated that way.
    Reproduce locally with a throwaway Postgres (`brew install postgresql@17`
    matches production's major version): apply `supabase/tests/auth_stub.sql`,
    then the files in the order `ci.yml` lists them.

- **`copyright-gate`** — runs `node scripts/check-copyright.mjs` over
  lesson and case MDX + quiz JSON (flags missing `credit`, external/hotlinked
  images, `materials/` references). Also **advisory**; the deeper,
  on-demand AI review is the `/copyright-check` skill (see "New lesson
  figure" under Common tasks).
- **`design-detect`** — **required**. Runs impeccable's design detector
  twice and posts findings as PR annotations: over `src/`, then over every
  public page rendered by `npm run dev` with no Supabase env (URLs from
  `scripts/design-detect-urls.mjs`), which runs the page-level rules (line
  length, text under 12px, skipped headings, cards in cards, contrast).
  Exit 2 means findings; advisory-severity findings (stragglers and the
  like) never fail it. Reproduce locally with the dev server running:
  `npx impeccable@<version> detect $(node scripts/design-detect-urls.mjs)`.
  Keep its version equal to the plugin `ref` in `.claude/settings.json`
  (convention #25).

If a job name changes, update the ruleset via:

```bash
gh api -X PUT repos/junbuluv/edu_webpage/rulesets/16747620 --input <new-payload>
```

## Conventions

1. **Lessons are content, not code.** New topics go in MDX. Only build a new
   React island if there is genuine interactivity (sliders, animation, quiz).
2. **Quiz JSON must match the discriminated union in `config.ts`.** Adding a
   new question type means extending that union _and_ the renderer in `Quiz.tsx`.
3. **Charts run client-side.** Mark islands with `client:load` (or `client:visible`
   for below-the-fold visualizations to defer hydration).
4. **Progress writes go through `src/lib/progress.ts`.** It transparently
   handles signed-in (Supabase) and anonymous (localStorage) cases. Don't
   sprinkle Supabase calls in components.
5. **Supabase is optional at runtime.** `createSupabaseServerClient` returns
   `null` when env vars are missing; middleware sets `locals.supabase = null`
   and redirects protected routes to `/auth/setup-required`. Public lessons +
   practice keep working without `.env`. Don't reintroduce a hard throw.
6. **RLS is the source of truth for access control.** When adding a table,
   add policies in `supabase/schema.sql` and regenerate types via
   `npm run supabase:types`. Tag the PR title with `db:` so reviewers check RLS.
   Also add the table to the "Client privileges" block at the end of
   `schema.sql` (revoke all, then grant exactly what each role needs): RLS does
   not cover TRUNCATE, REFERENCES, or TRIGGER, and project default privileges
   differ (production gives `service_role` everything; the audit staging
   project gave it nothing). `privilege_hygiene.sql` fails CI for a table left
   out.
   **Sanctioned exception:** instructor-facing data access (reads _and_ writes)
   goes through the service-role admin client (`@lib/supabase/admin`) + an
   app-side ownership / `isStaff` check, NOT RLS — see
   `api/instructor/workshops/*.ts` and
   `src/lib/instructor/{class-roster,roster-import}.ts`. Required because
   student email lives in `auth.users` (profiles holds only `email_hmac`),
   unreadable by any instructor RLS policy. Keep new instructor data access on
   this pattern; enforce ownership in app code (don't reassign another
   instructor's rows).
7. **Keep lessons calibrated.** If a slider is added, pick parameter ranges
   where students see textbook intuitions (e.g. fiscal expansion raises both Y
   and r). Document the parameter choice in a small caption.
8. **No build artifacts in git.** `.vercel/`, `.astro/`, and `dist/` are
   gitignored. Don't `git add -A` from a fresh build without checking
   `git status` first.
9. **PII hashing.** Sensitive identifiers other than `display_name` are
   HMAC'd before storage (emails as `email_hmac` once dedupe lands; IP/UA
   in `audit_log`). Use `hmacPII(value)` / `hmacPIIHex(value)` from
   `src/lib/crypto/pii.ts`. Never store plaintext PII you don't need.
   The HMAC secret (`PII_HMAC_SECRET`) lives outside the DB; rotation
   procedure is documented in `CONTRIBUTING.md`.
10. **Audit log writes go through `src/lib/audit.ts`.** Don't insert into
    `audit_log` directly from a page — always call `logDisclosure(ctx)`
    so IP/UA are HMAC'd consistently and the service-role client is used.
    Use `logDisclosureSafe(ctx)` (fail-open: logs a console error instead
    of throwing) on mutation paths where an audit-write failure shouldn't
    break the user action. Valid actions are the `DisclosureAction` union
    in `audit.ts` (e.g. `manage_archive`, `manage_enrollment`); add new
    ones there. Keep `actorRole` as the real role.
11. **`createSupabaseServerClient(cookies, headers, request)` needs all three
    args.** `getAll()` reads the _incoming_ Cookie header from `request` (not
    `cookies.headers()`, which is outgoing Set-Cookie). In `setAll`, local
    `COOKIE_OPTIONS` are spread _after_ Supabase's defaults so `secure: false`
    sticks on http://localhost in dev — don't invert that merge order.
12. **Use `isStaff(role)` / `isAdmin(role)` from `@lib/roles`** for any
    staff/admin gate — never inline `role === 'instructor' || role === 'admin'`.
    The `user_role` enum has three values: `student`, `instructor`,
    `admin` (TA was retired on 2026-10-07). Role is only half of a management
    check: managing a course also needs a teaching assignment
    (`canManageClass`, `instructorOwnsCourse`).
13. **`<ClientRouter />` is mounted in `BaseLayout`.** Cross-page nav
    uses Astro View Transitions. If a React island appears unresponsive
    after navigation, suspect stale DOM references in test/debug code
    rather than a hydration failure — confirm by checking the island
    element directly (`document.querySelector('astro-island')` should
    not have an `ssr` attribute after hydration).
14. **Don't add `materials/` to git.** That folder is in `.gitignore`
    and contains instructor-only artifacts (textbook chapter drafts,
    publisher `.docx` files, instructor headshot originals). The repo
    is public; the contents include third-party copyrighted material.
    If you find yourself considering `git add materials/` or removing
    the `.gitignore` entry, stop and ask the project owner. Lesson
    figures sourced from there are off-limits — see "New lesson figure"
    under Common tasks for the sanctioned sources.
15. **Auth URL convention: `/auth/signin` is canonical.** The page
    lives at `src/pages/auth/signin.astro` and matches the API handler
    at `/api/auth/signin` for naming consistency.
    `src/pages/auth/login.astro` is a 3-line frontmatter file that
    issues a 301 to `/auth/signin` preserving the query string —
    purely for old bookmarks and external references. **All internal
    links should point at `/auth/signin`**, not `/auth/login`. Don't
    add new code (links, redirect destinations, Supabase config) that
    references `/auth/login` — the redirect exists to catch external
    URLs, not internal ones.
16. **Form-handler error redirects target the page, not the API.**
    When a POST handler under `src/pages/api/...` needs to redirect on
    error (e.g., 23505 unique violation), the `Location:` header must
    point at the page that originated the form (e.g.,
    `/instructor/workshops/<slug>?error=already_opened`), **not** the
    API URL itself. The API route has no GET handler; if you redirect
    to `url.pathname` the browser follows via GET and lands on a
    Vercel 404. Pair this with the page reading `?error=` and `?ok=`
    from the query string and rendering a banner — the established
    pattern lives in `src/pages/instructor/workshops/[slug].astro`
    (after PR #68). Workshop slug or other form-derived ID can be
    pulled from `formData()` to build the right target.
17. **Quiz answers never reach the client.** Grading is server-side:
    the `Quiz.tsx` island POSTs responses to `/api/quiz/grade`, which
    calls the pure `gradeQuiz()` in `src/lib/quiz/grade.ts`. Pages
    render `toPublicQuestions()` (`src/lib/quiz/public.ts`), which
    strips `answer` / `correctIndex` / `correctIndices` / `explanation`
    before SSR, so correct answers are never in the page source or
    client bundle (this stops students pasting a quiz into an LLM for
    the key). Don't pass full answer data into client props or add a
    client-side grader. `grade.ts` is alias-free and unit-tested (see
    "Verifying"). Quizzes resolve through `loadGradableQuiz`
    (`src/lib/quiz/resolve.ts`), which loads either a git-authored quiz or
    a DB-authored archive quiz; the standalone Zod `question-schema.ts`
    re-validates DB-authored questions. Both are alias-free + tested.
18. **Never `.maybeSingle()` an `enrollments` query keyed only by
    `instructor_id`/`user_id` + `course_slug`.** Those filters can match
    multiple rows (an instructor with ≥2 students; a student enrolled
    across ≥2 semesters), and `.maybeSingle()` throws PGRST116 on >1 row —
    silently denying a legitimate instructor/student. Use `.limit(1)` + an
    array-length check instead. This bit ownership/visibility gates
    repeatedly (#93/#94); `instructorOwnsCourse` + `canViewCourse` in
    `src/lib/archive/access.ts` are the corrected pattern. (A `.maybeSingle()`
    keyed on the full enrollments PK — `user_id`+`course_slug`+`semester` —
    is safe, since that matches at most one row.)
19. **A role chosen at signup is a request, never an assignment.**
    `profiles.role` is written only by an admin (the `/admin` queue or
    `assign-role`) or by SQL. Signup inserts into `role_requests`, whose
    CHECK limits `requested_role` to `instructor` so a forged form value
    cannot request `admin`; the account keeps student-level access until
    approved. Don't add any path that sets `profiles.role` from user input.
20. **Never trust `data.user` from `supabase.auth.signUp()`.** On this
    project it resolves to `null` with **no error**: GoTrue returns a bare
    user object for confirmation-required signups and the installed
    supabase-js maps that shape to null. Code guarded on `if (data.user)`
    is dead code — this silently skipped terms acceptance at signup for
    months (the `/account/terms` gate masked it) and then dropped student
    IDs and role requests too (#122). Resolve the account through the
    service role by email instead, and guard writes on
    `profiles.created_at` being seconds old, so signing up with an
    already-registered email can never write to that account.
21. **Colors come from theme tokens.** Use `text-ink`, `text-heading`,
    `bg-accent`, `hover:bg-accent-strong`, `bg-brand` and friends; never raw
    `blue-*` classes for brand color. Status colors (emerald, amber, rose,
    red, sky) stay Tailwind classes. h1–h3 are Baruch Blue through one base
    rule; give a heading an explicit `text-*` class when it sits on a tinted
    status panel.
22. **Never put `\$` inside `$…$` lesson math.** remark-math does not honor
    backslash escapes inside math, so the `$` ends the span early and the
    rest of the sentence renders as garbled, unbreakable math. Write
    currency as text (`\$5`) or, inside math, as `\text{\textdollar}5`.
23. **The tutor sees lesson MDX, never answer keys.** Its context is the
    coach rules plus the current lesson's body (`lessonToContext`). Never add
    quiz JSON, workshop JSON (`notes` hold answers), or archive content to
    the tutor prompt, and never send names, emails, or student IDs to the
    model or log message text. Coach mode is prompt-level only; the
    answer-key boundary stays `toPublicQuestions()` plus server-side grading
    (#17).
24. **Every form control gets an accessible name, and page-load code never
    calls `scrollIntoView`.** Point `aria-labelledby` at the visible label
    (with `useId()`), wrap the control in a `<label>`, or pair `htmlFor`/`id`,
    so a screen reader names the parameter a slider changes;
    `src/lib/a11y/control-labels.test.ts` parses every component's JSX and
    fails otherwise. `scrollIntoView` also moves Chromium's sequential-focus
    starting point, so on load it makes the first Tab skip the skip link
    (scroll the container's `scrollTop` instead; `focus-start.test.ts`).
    `BaseLayout` owns the skip link (`#main`) and the footer link to
    `/accessibility`; keep that page's claims true when features change.
25. **Impeccable's suggestions still answer to this repo's tests.** The
    impeccable design skill is a Claude Code plugin pinned in
    `.claude/settings.json` (`ref`, now `skill-v4.9.1`); its context files
    are `PRODUCT.md` and `DESIGN.md` at the root, plus
    `.impeccable/design.json`. Anything it proposes must still pass the
    color tests (`theme-tokens.test.ts`, `no-hardcoded-colors.test.ts`,
    convention #21) and the form-label test (`control-labels.test.ts`,
    convention #24). Where its taste and the Baruch Blue spec disagree, the
    spec wins. Update `DESIGN.md` together with any token change in
    `global.css` or `tailwind.config.mjs`. The required `design-detect`
    job enforces two of its rules: text blocks stop at `max-w-measure`
    (52ch, about 73 characters per line) and no text goes under 12px.

## Hosted Supabase gotchas

- **Paste `supabase/schema.sql` end-to-end**, not in chunks. Supabase SQL
  Editor wraps the script in a single transaction; partial runs abort with
  cryptic "relation X does not exist" cascade errors. The file is idempotent
  (safe to re-run on top of itself).
- **`pg_cron` must be enabled via Dashboard → Database → Extensions** before
  SQL `create extension` succeeds. The schema wraps the call in a do-block so
  absence doesn't abort the migration; retention jobs simply won't schedule
  until enabled.
- **`alter database postgres set app.pii_hmac_secret = ...` is rejected**
  (`42501: permission denied`). The trigger gracefully falls back to NULL
  `email_hmac`. Long-term fix is Supabase Vault or a per-call parameter;
  for now, email dedup-by-hash is a no-op on hosted projects.
- **Auth email is custom SMTP via Resend, and it works to Baruch
  addresses** (shipped 2026-08-26). Supabase Auth → SMTP Settings points at
  `smtp.resend.com:465`, sender `noreply@baruchfinance.com`, domain verified
  in Resend with SPF/DKIM in Cloudflare DNS. This replaced Supabase's
  built-in sender, which cuny.edu (Microsoft 365 / EOP) dropped server-side
  with no bounce. `gmail.com` stays in the signup allowlist as a fallback.
  For dev you can still confirm by hand:
  `update auth.users set email_confirmed_at = now() where email = '...';`
- **The auth email templates must link to `/auth/confirm`, not the default
  PKCE URL.** Supabase Auth → Email Templates:
  - Confirm signup:
    `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`
  - Reset password:
    `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/auth/reset`

  The default `{{ .ConfirmationURL }}` runs the PKCE `?code=` flow, whose
  verifier lives in the browser that started signup, so opening the link on
  a phone or in a mail client fails with "PKCE code verifier not found in
  storage" even though the email was already verified. `/auth/confirm` uses
  `verifyOtp` server-side and works from any device. Templates live only in
  the dashboard — they are not in this repo, so re-check them after any
  project restore.

- **The signup domain allowlist is also enforced by an Auth hook.** The form
  checks `ALLOWED_EMAIL_DOMAINS`, but anyone with the public anon key can call
  `/auth/v1/signup` directly, so Supabase Auth → Hooks → **Before User
  Created** runs `public.hook_before_user_created` (in `schema.sql`), which
  rejects other domains with a 403. The function ships with `schema.sql`; the
  hook itself is enabled in the dashboard only, so re-check it after any
  project restore. Keep the function's array equal to `ALLOWED_EMAIL_DOMAINS`
  (`email-allowlist.test.ts` fails on drift).
- **Outlook/Gmail link scanners consume one-time links.** A pre-fetched
  confirmation link is spent before the student clicks it; the account is
  confirmed anyway, so `/auth/confirm` answers with "already used — try
  signing in" rather than a dead end. Expect students to report this.
- **Adding values to `user_role`** uses `alter type user_role add value if
not exists '<value>';`. Postgres enforces two related restrictions
  around enum value additions, and Supabase SQL Editor (which wraps the
  whole paste in one transaction) can trip either:
  - `25001: ALTER TYPE … ADD cannot run inside a transaction block` —
    the `ALTER TYPE` statement itself is rejected. Run it alone in its
    own query, then re-paste the rest of `schema.sql`.
  - `55P04: unsafe use of new value "X" of enum type … New enum values
must be committed before they can be used` — the `ALTER TYPE`
    succeeded but a later statement in the same transaction (a
    `CHECK`, RLS policy, or `WHERE … in (...)` literal) referenced the
    new value before the implicit commit. Same fix: run the `ALTER
TYPE` standalone first; on the re-paste it becomes a no-op (since
    the value now exists) and the rest runs cleanly.
- **Removing a value from an enum** has no `DROP VALUE`: rebuild the type.
  The TA removal (2026-10-07) is the pattern. Its guarded block was deleted
  from `schema.sql` on 2026-11-25, once production had run it; a copy is at
  the top of `supabase/tests/fixtures/pre_eco_removal_schema.sql`. It works
  like this: record and drop the policies and column triggers that depend
  on the type, remap or reject leftover rows, swap the columns to a new type,
  drop and rename, restore defaults, and let the rest of the script recreate
  what was dropped, with a check at the end of the script.

## Vercel deployment gotchas

- **Env vars must be set manually in Vercel UI.** The Supabase-Vercel
  Integration is a separate install from the Supabase-GitHub Integration
  and most setups have only the latter. Four runtime secrets need
  **Production and Preview**: `PUBLIC_SUPABASE_URL`,
  `PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and
  `PII_HMAC_SECRET`. No var uses Development: local dev reads `.env`, and
  nothing here runs `vercel dev` or `vercel env pull`. If Production scope is
  unchecked on any of the four, the prod runtime gets `undefined` and
  middleware redirects every authenticated request to
  `/auth/setup-required`. Set `PUBLIC_SITE_URL` to the canonical URL in
  Production; Preview may leave it unset because auth callbacks fall back to
  Vercel's deployment URL. Production only: `CRON_SECRET` (sensitive, 16+
  characters; Vercel sends it as a bearer token to the daily
  `/api/cron/archive-upload-cleanup`, which rejects every run without it),
  `RESEND_API_KEY` (admin alert email, fail-open) and `MASSIVE_API_KEY`
  (sensitive; the Lab's end-of-day prices; unset = the today's-market page
  says prices are not available). Run a cron by hand with
  `vercel crons run <path>` from a scratch folder linked to `edu-webpage`
  (delete it after: linking writes a token to `.env.local`).
  `AI_GATEWAY_API_KEY`
  (optional; turns on the lesson tutor) is a sensitive var on Production and
  Preview only, since Vercel doesn't allow sensitive vars in Development.
  Server env vars are inlined at build time, so redeploy after changing any
  of them. Vercel CLI 54 in agent mode loops on `git_branch_required` when
  adding a Preview var for all branches: add Production first, then add
  Preview to that entry's targets (dashboard edit, or a REST `PATCH` of its
  `target`).
- **Production auto-deploy from `main` is not reliable.** Several merges to
  `main` have failed to trigger production deploys (only preview-on-PR fires
  reliably). On 2026-11-16 the #141 merge (`a54b12b`) got no deployment at
  all: Vercel's activity log had no entry for it, nothing was skipped or
  failed, and the project settings were fine (Git deploys on, production
  branch `main`, no Ignored Build Step). GitHub's notice of the push never
  reached Vercel, or Vercel dropped it; only Vercel support can trace that.
  So after every merge, confirm Vercel deployed that SHA (an automatic
  deploy starts within seconds). The `Vercel deploy guard` workflow
  (`.github/workflows/vercel-deploy-guard.yml`, added 2026-11-24) does this
  after every push to `main`: if no `Vercel` status appears within 5
  minutes, it calls the `deploy-guard` deploy hook (GitHub secret
  `VERCEL_DEPLOY_HOOK_URL`), which builds the head of `main`, and its run
  ends with a warning. Run it by hand with `force` to test the hook. To check
  by hand: Vercel reports to GitHub as a commit status
  named `Vercel` (plus a GitHub Deployment), not a check-run, so a check-run
  query comes back empty even after a good deploy. Check
  `gh api repos/junbuluv/edu_webpage/commits/<sha>/status --jq '.statuses[] | select(.context == "Vercel") | .state'`
  (expect `success`) or
  `vercel ls edu-webpage --scope junbuluvs-projects -m githubCommitSha=<sha>`.
  If neither shows a production deploy within a few minutes, start one: in
  the Vercel dashboard, Deployments → Create Deployment → `main`, or from the
  CLI (next bullet). Don't use Redeploy on the latest deployment: it rebuilds
  that deployment's older commit, not the one that was missed.
- **Deploy from the CLI out of an exact copy of the commit, never from the
  working folder.** The working folder is not linked to the project
  (`.vercel/` is gitignored, and was gone as of 2026-11-16). Vercel documents
  `.vercelignore` as the way to keep files out of a CLI upload, and the repo
  has none, so a deploy from the working folder may upload the gitignored
  `materials/` (copyrighted, convention #14) and your `.env`, which the
  production build would then read. Instead:

  ```bash
  D=$(mktemp -d) && git archive <sha> | tar -x -C "$D" && cd "$D"
  vercel link --yes --project edu-webpage --scope junbuluvs-projects
  rm -f .env.local  # link saves a Vercel login token here
  vercel deploy --prod --yes --scope junbuluvs-projects --meta githubCommitSha=<sha>
  ```

  `vercel login` is the owner's to do (a device code approved in the
  browser). `--meta githubCommitSha` keeps the `vercel ls` check above
  working; GitHub still shows no `Vercel` status for a CLI deploy. The
  canonical project is **`edu-webpage`** (aliases `baruchfinance.com`, `www`,
  and `edu-webpage-fawn.vercel.app`). A duplicate auto-created project
  (`edu-webpage-m3av`) was deleted; if a second project reappears wired to
  this same repo it double-deploys every push, so remove it.

- **Astro 5's built-in `security.checkOrigin` is disabled** in
  `astro.config.mjs`; `src/middleware.ts` performs the replacement check. It
  accepts the request/forwarded/configured Vercel origins and rejects
  cross-site browser mutations before auth or body parsing. Keep this guard in
  place if proxy header behavior changes.
- **`site:` in `astro.config.mjs` must match the deployed origin.** Currently
  set to `https://baruchfinance.com` (custom domain, Cloudflare Registrar +
  Cloudflare DNS in DNS-only mode, cut over 2026-08-25; the old
  `edu-webpage-fawn.vercel.app` alias still serves). Affects sitemap.xml
  URLs, `<link rel="canonical">` tags, and `Astro.site`. If the origin ever
  changes again: single-line PR here, plus updating Supabase Auth URL
  Configuration + `PUBLIC_SITE_URL` env var. Auth email is custom SMTP via
  Resend (`noreply@baruchfinance.com`, domain verified in Resend;
  SPF/DKIM records live in Cloudflare DNS).
  Supabase's Redirect URLs must also include the exact production callback and
  `https://*-<team-or-account-slug>.vercel.app/**` for preview auth links.

## Common tasks

- **New lesson**: copy `src/content/lessons/fin-3610/credit-risk-and-spreads.mdx`
  as a template; pick a unique `order:` within the course.
- **New quiz**: add JSON under `src/content/quizzes/`. The slug must match
  `quizSlug:` in the lesson frontmatter to link them.
- **New case study**: add MDX under `src/content/cases/<course>/` (copy
  `yield-curve.mdx`): the question, the data, the calculation once by hand,
  the simulation, takeaways, limits. List `sources` in the frontmatter, name
  the lessons to read first in `relatedLessons`, and add a quiz whose
  `caseSlug` is the case's slug. Every number in the text must come from the
  case's data file or a cited filing; recompute quiz answers from the data.
  Use only sources in `accepted-sources.md`.
- **New visualization**: drop a `.tsx` under `src/components/viz/`. Keep it
  self-contained, accept props for any tunable parameters, default to a
  calibrated baseline, include a "Reset" affordance for sliders. Wrap the
  chart's sized container in `ChartFrame` (`src/components/viz/ChartFrame.tsx`)
  with a `description` of what is plotted and a `summary` of the current
  values in words (reuse the on-screen readout); screen readers hear the
  summary when a slider moves. `chart-alternatives.test.ts` fails on a bare
  chart, and `control-labels.test.ts` on an unlabeled slider (convention 24).
- **New lesson figure**: pick a source — for empirical charts default to
  FRED (`fredgraph.png?id=SERIES`, US public-domain), download under
  `public/figures/<course>/<slug>/`, embed via the `Figure` MDX component
  with `src`, `alt`, `caption`, and `credit`. For company-specific data,
  hand-curate from SEC EDGAR filings into a `BarFigure` with inline
  `data={[...]}`. **Avoid textbook scans, Bloomberg screenshots, or
  third-party paid charts** — the repo is public and copyright risk is
  real. Use Wikimedia Commons as a backup for diagrams; never use the
  `materials/` folder. Before posting, run the `/copyright-check` skill:
  it runs the deterministic `scripts/check-copyright.mjs` gate (same as
  CI) plus the `copyright-critic` and `content-critic` agents. The
  cleared-sources allowlist (owner-confirmed LSEG/Refinitiv, Moody's,
  S&P) lives in `.claude/skills/copyright-check/accepted-sources.md`.
- **Schema change**: edit `supabase/schema.sql` (idempotent, always re-runnable),
  apply in Supabase SQL editor, rerun `npm run supabase:types`, commit both
  the SQL and the regenerated `database.types.ts`.
- **Open a PR**: branch naming `feat/<slug>`, `fix/<slug>`, `lesson/<slug>`,
  `chore/<slug>`. The PR template is required reading — fill the verification
  checklist.
- **New workshop**: drop a JSON under `src/content/workshops/` matching
  the `workshops` collection schema in `config.ts` (5–7 questions, course
  must be a slug in `COURSE_SLUGS`). Visible at `/workshops/<slug>`
  and the per-course index `/{course}/workshops` to enrolled students
  (staff see a preview).
- **Open a workshop window**: as a staff user, visit
  `/instructor/workshops/<slug>` and use the class/time/geofence form.
  Also supports SQL inserts; see `CONTRIBUTING.md`.
- **Promote a user**: in Supabase SQL Editor,
  ```sql
  update public.profiles set role = '<student|instructor|admin>'
   where id = (select id from auth.users where email = '<them>');
  ```
  **Granting `admin` stays SQL-only by design.** `student|instructor`
  can also be set from `/admin` (by email, or by approving a signup
  request). **Pending promotion** (account not yet created):
  `konstantin.kucheryavyy@baruch.cuny.edu` → `admin` after first signup.
- **Approve a staff-access request**: someone who picked lecturer at
  signup appears in "Staff access requests" at the top of `/admin`
  (you also get an email). Approve sets the role immediately; deny leaves
  them a student. Both are audit-logged as `promote_role` with
  `metadata.via = 'signup_request'`, and neither can touch an admin
  account or re-decide a settled request.
- **Bootstrap a fresh Supabase project for dev/test**: run the full
  `supabase/schema.sql` once, sign up via `/auth/signup`, then in SQL Editor:
  `update auth.users set email_confirmed_at = now() where email = '<you>';`
  If signup pre-dated the schema, also:
  `insert into public.profiles (id, role) select id, 'student' from auth.users where email = '<you>' on conflict do nothing;`
  Then promote, enroll, and open a workshop administration per the examples
  in `CONTRIBUTING.md`.

## Verifying before declaring done

1. `npm run typecheck` — must pass.
2. `npm run format` — Prettier, configured in `.prettierrc.json` (single-quote,
   semi, `trailingComma: all`, `printWidth: 80`, `proseWrap: preserve`, plus
   `prettier-plugin-astro`). Safe and idempotent — the whole tree was
   normalized when the config landed, so a run only touches what you changed.
   `proseWrap: preserve` means lesson prose is never reflowed, and Prettier
   leaves `$…$` math untouched. Run it before committing.
3. `node --test 'src/lib/**/*.test.ts'` — unit tests for pure logic
   (aggregation, at-risk rules, CSV parsing, quiz grading). `node --test`
   strips TS types but does NOT resolve `@lib/*` path aliases, so anything
   it tests must be alias-free — that's why pure logic is split into
   `progress-aggregate.ts` / `roster-csv.ts` / `roster-export.ts` / `quiz/grade.ts` /
   `attendance-weekly.ts` / `auth/signup-role.ts` / `auth/pwned.ts` / `admin/role-decision.ts` / `text/plural.ts` /
   `theme/contrast.ts` / `chart/series-color.ts` / `animation/typing-limit.ts` /
   `tutor/{request,lesson-context,prompt,provider-options,math-delims,errors,eval,remaining,stream,thinking}.ts` /
   `cases/{yield-curve,beta-sampling,wacc,union-pacific,dcf,random,pme}.ts` /
   `bonds/callable.ts` / `factors/ols.ts` / `clo/{waterfall,economy,loans,deal,simulate,managers,save}.ts` / `lbo/model.ts` /
   `lab/{portfolio,metrics,factors,replay,storage,closes,update,kenfrench,zip,universe,contest,review,replay-contest}.ts`,
   separate from the `@lib`-importing service-role modules. Keep that split
   when adding testable logic. 555 tests as of 2026-12-16.
4. `npm run build` — must compile cleanly. Build env needs at minimum:
   ```bash
   PUBLIC_SUPABASE_URL=https://placeholder.supabase.co \
   PUBLIC_SUPABASE_ANON_KEY=placeholder \
   PUBLIC_SITE_URL=http://localhost:4321 \
   npm run build
   ```
5. `npm run dev` and exercise the affected lesson/quiz in a browser.

If you touched anything Supabase-related, also re-run `supabase/schema.sql`
in a scratch project and confirm RLS still blocks cross-user reads.

## Tone for content

Direct, mathematical when useful, no AI-pitch padding. The audience is
undergrads in a finance class. Lead with the equation, then the
intuition, then the simulation. Avoid em-dashes everywhere and rule-of-three
filler.

## gstack (recommended)

This project uses [gstack](https://github.com/garrytan/gstack) for AI-assisted workflows.
Install it for the best experience:

```bash
git clone --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack
cd ~/.claude/skills/gstack && ./setup --team
```

Skills like /qa, /ship, /review, /investigate, and /browse become available after install.
Use /browse for all web browsing. Use ~/.claude/skills/gstack/... for gstack file paths.

A reference clone lives at `gstack_upstream/` (gitignored). It's the same
toolkit, useful for reading the script source — do not import from it into
the app.
