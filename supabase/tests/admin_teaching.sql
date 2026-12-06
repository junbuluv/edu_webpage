-- An admin can teach a class (2026-12-06): an admin's active teaching
-- assignment lets students enroll under them and resolves as the students'
-- current class, a student account still cannot hold an active assignment,
-- and an admin who owns class rows cannot be demoted to student without the
-- offboarding hand-over. Everything runs in one transaction that is rolled
-- back, so the suites after this one see no extra rows.
begin;

insert into auth.users (
  id, email, email_confirmed_at, aud, role, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000301', 'teach-admin@example.test', now(), 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-0000-0000-000000000302', 'teach-student@example.test', now(), 'authenticated', 'authenticated', now(), now())
on conflict (id) do nothing;

insert into public.profiles (id, role) values
  ('00000000-0000-0000-0000-000000000301', 'admin'),
  ('00000000-0000-0000-0000-000000000302', 'student')
on conflict (id) do update set role = excluded.role;

-- An admin may hold an active assignment.
insert into public.teaching_assignments (instructor_id, course_slug, semester, active)
values ('00000000-0000-0000-0000-000000000301', 'fin-3610', 'spring-2027', true);

-- A student enrolls under that admin, and it is the student's current class.
insert into public.enrollments (user_id, course_slug, instructor_id, semester)
values (
  '00000000-0000-0000-0000-000000000302', 'fin-3610',
  '00000000-0000-0000-0000-000000000301', 'spring-2027'
);

do $$
declare
  v_instructor uuid;
begin
  select instructor_id into v_instructor
    from public.resolve_current_enrollment_scope(
      '00000000-0000-0000-0000-000000000302', 'fin-3610'
    );
  if v_instructor is distinct from '00000000-0000-0000-0000-000000000301' then
    raise exception 'expected the admin as the current instructor, got %', v_instructor;
  end if;
end $$;

-- A student account still cannot hold an active assignment.
do $$
begin
  insert into public.teaching_assignments (instructor_id, course_slug, semester, active)
  values ('00000000-0000-0000-0000-000000000302', 'fin-3610', 'spring-2027', true);
  raise exception 'a student was given an active teaching assignment';
exception when sqlstate '23514' then
  null;
end $$;

-- Demoting the teaching admin to student needs the offboarding hand-over.
do $$
begin
  update public.profiles set role = 'student'
   where id = '00000000-0000-0000-0000-000000000301';
  raise exception 'a teaching admin was demoted while owning class rows';
exception when sqlstate '23514' then
  null;
end $$;

rollback;
