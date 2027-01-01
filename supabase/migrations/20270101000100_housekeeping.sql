-- Scheduled housekeeping.
--   daily   delete the text and identifiers of letters opened more than 30 days ago (unless held)
--   daily   delete anonymous sessions older than 90 days
--   hourly  forget screening attempts older than a day

create extension if not exists pg_cron;

create function private.cleanup_anonymous_users()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from auth.users
   where is_anonymous
     and created_at < now() - interval '90 days'
     and id not in (select user_id from private.admins);
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

revoke all on function private.cleanup_anonymous_users() from public, anon, authenticated;

select cron.schedule('sealed-letter-purge-letters', '17 3 * * *', 'select private.purge_letters()');
select cron.schedule('sealed-letter-anonymous-users', '37 3 * * *', 'select private.cleanup_anonymous_users()');
select cron.schedule('sealed-letter-attempts', '5 * * * *', 'select private.cleanup_attempts()');
