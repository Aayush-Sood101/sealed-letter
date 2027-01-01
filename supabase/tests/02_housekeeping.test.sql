begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select is(
  (select count(*)::int from cron.job where jobname like 'sealed-letter-%' and active),
  3, 'three housekeeping jobs are scheduled');
select is(
  (select command from cron.job where jobname = 'sealed-letter-purge-letters'),
  'select private.purge_letters()', 'the purge job calls purge_letters');
select ok(not has_function_privilege('anon', 'private.cleanup_anonymous_users()', 'execute'),
  'anon cannot delete users');
select ok(not has_function_privilege('authenticated', 'private.cleanup_anonymous_users()', 'execute'),
  'signed-in users cannot delete users');

-- An old anonymous user goes; a new one, an old admin and an old email user stay.
insert into auth.users (id, instance_id, aud, role, is_anonymous, created_at, updated_at)
values
  ('bbbbbbbb-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', true, now() - interval '100 days', now()),
  ('bbbbbbbb-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', true, now() - interval '10 days', now()),
  ('bbbbbbbb-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', true, now() - interval '100 days', now()),
  ('bbbbbbbb-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', false, now() - interval '100 days', now());
insert into private.admins (user_id) values ('bbbbbbbb-0000-0000-0000-000000000003');

select ok(private.cleanup_anonymous_users() >= 1, 'old anonymous sessions are deleted');
select is(
  (select array_agg(id order by id)::text from auth.users where id::text like 'bbbbbbbb-%'),
  '{bbbbbbbb-0000-0000-0000-000000000002,bbbbbbbb-0000-0000-0000-000000000003,bbbbbbbb-0000-0000-0000-000000000004}',
  'new anonymous sessions, admins and email users are kept');

select * from finish();
rollback;
