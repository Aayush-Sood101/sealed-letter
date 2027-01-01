-- The Sealed Letter: schema, access rules and the functions that pass letters along.
--
-- Layout
--   public.chain_links   the chain everyone can see: numbers, times, word counts, hashes. No text.
--   private.*            everything else. The `private` schema is not exposed through the API, and
--                        no browser role has any privilege on it.
--   public.* functions   SECURITY DEFINER, executable by service_role only (the edge functions).
--
-- Letter text is encrypted by the edge functions before it reaches the database (AES-256-GCM);
-- the database only ever stores ciphertext.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- The public chain
-- ---------------------------------------------------------------------------------------------

create table public.chain_links (
  seq bigint primary key check (seq >= 1),
  sealed_at timestamptz not null,
  opened_at timestamptz,
  word_count integer not null check (word_count >= 0),
  status text not null default 'sealed' check (status in ('sealed', 'opened', 'withdrawn')),
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  prev_hash text not null check (prev_hash ~ '^[0-9a-f]{64}$'),
  hash text not null unique check (hash ~ '^[0-9a-f]{64}$')
);

comment on table public.chain_links is
  'One row per letter. Public: no text, no writer, no reader. Each hash covers the previous one.';

alter table public.chain_links enable row level security;
revoke all on table public.chain_links from anon, authenticated;
grant select on table public.chain_links to anon, authenticated;
create policy "Anyone can read the chain" on public.chain_links
  for select to anon, authenticated using (true);

alter publication supabase_realtime add table public.chain_links;

-- ---------------------------------------------------------------------------------------------
-- Private tables
-- ---------------------------------------------------------------------------------------------

create table private.letters (
  seq bigint primary key references public.chain_links (seq),
  ciphertext text,               -- base64 AES-256-GCM ciphertext; null once purged or withdrawn
  iv text,                       -- base64 12-byte nonce
  writer_id uuid,                -- anonymous auth user; null once purged
  ip_hash text,                  -- HMAC of the writer's IP; null once purged
  screening jsonb not null default '{}'::jsonb, -- verdict and reason code only, never text
  created_at timestamptz not null default now(),
  opened_by uuid,                -- the one reader
  opened_at timestamptz,
  purge_after timestamptz,       -- opened_at + 30 days
  held boolean not null default false -- true while a report is open
);
create index letters_writer_idx on private.letters (writer_id, created_at);
create index letters_ip_idx on private.letters (ip_hash, created_at);
create index letters_reader_idx on private.letters (opened_by);
create index letters_purge_idx on private.letters (purge_after) where ciphertext is not null;

create table private.reports (
  id bigint generated always as identity primary key,
  seq bigint not null unique references public.chain_links (seq),
  reporter_id uuid not null,
  reason text not null check (char_length(reason) between 1 and 500),
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'dismissed', 'actioned'))
);

create table private.blocklist (
  id bigint generated always as identity primary key,
  writer_id uuid,
  ip_hash text,
  reason text,
  created_at timestamptz not null default now(),
  check (writer_id is not null or ip_hash is not null)
);
create index blocklist_writer_idx on private.blocklist (writer_id);
create index blocklist_ip_idx on private.blocklist (ip_hash);

create table private.attempts (
  ip_hash text not null,
  at timestamptz not null default now()
);
create index attempts_ip_idx on private.attempts (ip_hash, at);

create table private.settings (
  id integer primary key default 1 check (id = 1),
  paused boolean not null default false,
  max_per_writer_per_day integer not null default 1 check (max_per_writer_per_day >= 1),
  max_per_ip_per_day integer not null default 3 check (max_per_ip_per_day >= 1),
  max_attempts_per_ip_per_hour integer not null default 10 check (max_attempts_per_ip_per_hour >= 1)
);
insert into private.settings default values;

create table private.chain_state (
  id integer primary key default 1 check (id = 1),
  head_seq bigint references public.chain_links (seq)
);
insert into private.chain_state default values;

create table private.admins (
  user_id uuid primary key,
  added_at timestamptz not null default now()
);

create table private.admin_reads (
  id bigint generated always as identity primary key,
  seq bigint not null references public.chain_links (seq),
  report_id bigint not null references private.reports (id),
  admin_id uuid not null,
  read_at timestamptz not null default now()
);

-- Defence in depth: RLS on, no policies, so even a mistaken grant exposes nothing.
alter table private.letters enable row level security;
alter table private.reports enable row level security;
alter table private.blocklist enable row level security;
alter table private.attempts enable row level security;
alter table private.settings enable row level security;
alter table private.chain_state enable row level security;
alter table private.admins enable row level security;
alter table private.admin_reads enable row level security;

-- ---------------------------------------------------------------------------------------------
-- Hashing
-- ---------------------------------------------------------------------------------------------

-- hash = sha256_hex(prev_hash ":" seq ":" sealed_at ":" content_digest), with sealed_at written
-- as an ISO-8601 UTC timestamp with milliseconds, e.g. 2027-01-01T08:00:00.123Z.
-- The browser reproduces this to verify the chain (web/src/chain.ts, _shared/chain.ts).
create function private.link_hash(p_prev text, p_seq bigint, p_sealed_at timestamptz, p_digest text)
returns text
language sql
stable
set search_path = ''
as $$
  select encode(
    extensions.digest(
      p_prev || ':' || p_seq::text || ':'
        || to_char(p_sealed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        || ':' || p_digest,
      'sha256'
    ),
    'hex'
  )
$$;

create function private.content_digest(p_iv text, p_ciphertext text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(p_iv || '.' || p_ciphertext, 'sha256'), 'hex')
$$;

-- ---------------------------------------------------------------------------------------------
-- Passing letters
-- ---------------------------------------------------------------------------------------------

-- Cheap checks before the (slow, external) screening step. Records the attempt, so it returns a
-- status code instead of raising (a raise would roll the attempt back).
create function public.letter_precheck(p_writer uuid, p_ip_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings private.settings%rowtype;
  v_head bigint;
begin
  if p_writer is null then
    return 'writer_required';
  end if;
  if p_ip_hash is not null then
    insert into private.attempts (ip_hash) values (p_ip_hash);
  end if;

  select * into v_settings from private.settings where id = 1;
  select head_seq into v_head from private.chain_state where id = 1;

  if v_settings.paused then return 'paused'; end if;
  if v_head is null then return 'chain_empty'; end if;
  if exists (
    select 1 from private.blocklist
    where writer_id = p_writer or (p_ip_hash is not null and ip_hash = p_ip_hash)
  ) then
    return 'blocked';
  end if;
  if p_ip_hash is not null and (
    select count(*) from private.attempts
    where ip_hash = p_ip_hash and at > now() - interval '1 hour'
  ) > v_settings.max_attempts_per_ip_per_hour then
    return 'limit_attempts';
  end if;
  if (select writer_id from private.letters where seq = v_head) = p_writer then
    return 'own_letter';
  end if;
  if (
    select count(*) from private.letters
    where writer_id = p_writer and created_at > now() - interval '24 hours'
  ) >= v_settings.max_per_writer_per_day then
    return 'limit_writer';
  end if;
  if p_ip_hash is not null and (
    select count(*) from private.letters
    where ip_hash = p_ip_hash and created_at > now() - interval '24 hours'
  ) >= v_settings.max_per_ip_per_day then
    return 'limit_ip';
  end if;
  return 'ok';
end
$$;

-- The swap. Locks the head of the chain, so concurrent writers are served one at a time and each
-- receives a different letter. Raises a short code on any refusal; nothing is stored then.
create function public.pass_letter(
  p_writer uuid,
  p_ip_hash text,
  p_ciphertext text,
  p_iv text,
  p_words integer,
  p_screening jsonb
)
returns table (
  received_seq bigint,
  received_ciphertext text,
  received_iv text,
  received_sealed_at timestamptz,
  new_seq bigint
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings private.settings%rowtype;
  v_head bigint;
  v_head_letter private.letters%rowtype;
  v_head_link public.chain_links%rowtype;
  v_new bigint;
  v_sealed timestamptz := date_trunc('milliseconds', now());
  v_digest text;
begin
  if p_writer is null then raise exception 'writer_required'; end if;
  if p_ciphertext is null or p_iv is null then raise exception 'letter_required'; end if;

  select head_seq into v_head from private.chain_state where id = 1 for update;
  select * into v_settings from private.settings where id = 1;

  if v_settings.paused then raise exception 'paused'; end if;
  if v_head is null then raise exception 'chain_empty'; end if;
  if exists (
    select 1 from private.blocklist
    where writer_id = p_writer or (p_ip_hash is not null and ip_hash = p_ip_hash)
  ) then
    raise exception 'blocked';
  end if;

  select * into v_head_letter from private.letters where seq = v_head;
  select * into v_head_link from public.chain_links where seq = v_head;

  if v_head_letter.writer_id = p_writer then raise exception 'own_letter'; end if;
  if (
    select count(*) from private.letters
    where writer_id = p_writer and created_at > now() - interval '24 hours'
  ) >= v_settings.max_per_writer_per_day then
    raise exception 'limit_writer';
  end if;
  if p_ip_hash is not null and (
    select count(*) from private.letters
    where ip_hash = p_ip_hash and created_at > now() - interval '24 hours'
  ) >= v_settings.max_per_ip_per_day then
    raise exception 'limit_ip';
  end if;

  -- Open the head for this writer.
  update private.letters
     set opened_by = p_writer,
         opened_at = now(),
         purge_after = now() + interval '30 days'
   where seq = v_head;
  update public.chain_links
     set status = 'opened', opened_at = v_sealed
   where seq = v_head and status = 'sealed';

  -- Seal the new letter as the new head.
  v_new := v_head + 1;
  v_digest := private.content_digest(p_iv, p_ciphertext);
  insert into public.chain_links (seq, sealed_at, word_count, status, content_digest, prev_hash, hash)
  values (
    v_new, v_sealed, greatest(coalesce(p_words, 0), 0), 'sealed', v_digest, v_head_link.hash,
    private.link_hash(v_head_link.hash, v_new, v_sealed, v_digest)
  );
  insert into private.letters (seq, ciphertext, iv, writer_id, ip_hash, screening)
  values (v_new, p_ciphertext, p_iv, p_writer, p_ip_hash, coalesce(p_screening, '{}'::jsonb));
  update private.chain_state set head_seq = v_new where id = 1;

  return query select
    v_head, v_head_letter.ciphertext, v_head_letter.iv, v_head_link.sealed_at, v_new;
end
$$;

-- Letter #1. Only while the chain is empty.
create function public.seed_genesis(
  p_writer uuid,
  p_ciphertext text,
  p_iv text,
  p_words integer,
  p_screening jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_head bigint;
  v_sealed timestamptz := date_trunc('milliseconds', now());
  v_digest text;
  v_prev text := repeat('0', 64);
begin
  if p_ciphertext is null or p_iv is null then raise exception 'letter_required'; end if;
  select head_seq into v_head from private.chain_state where id = 1 for update;
  if v_head is not null or exists (select 1 from public.chain_links) then
    raise exception 'chain_not_empty';
  end if;
  v_digest := private.content_digest(p_iv, p_ciphertext);
  insert into public.chain_links (seq, sealed_at, word_count, status, content_digest, prev_hash, hash)
  values (
    1, v_sealed, greatest(coalesce(p_words, 0), 0), 'sealed', v_digest, v_prev,
    private.link_hash(v_prev, 1, v_sealed, v_digest)
  );
  insert into private.letters (seq, ciphertext, iv, writer_id, ip_hash, screening)
  values (1, p_ciphertext, p_iv, p_writer, null, coalesce(p_screening, '{}'::jsonb));
  update private.chain_state set head_seq = 1 where id = 1;
  return 1;
end
$$;

-- What a visitor's own session has written and received (numbers and states only).
create function public.my_letters(p_user uuid)
returns table (
  seq bigint,
  role text,
  status text,
  sealed_at timestamptz,
  opened_at timestamptz,
  reportable boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.seq,
         case when l.writer_id = p_user then 'wrote' else 'received' end,
         c.status, c.sealed_at, c.opened_at,
         coalesce(l.opened_by = p_user and l.ciphertext is not null
           and l.opened_at > now() - interval '30 days'
           and not exists (select 1 from private.reports r where r.seq = l.seq), false)
    from private.letters l
    join public.chain_links c on c.seq = l.seq
   where p_user is not null and (l.writer_id = p_user or l.opened_by = p_user)
   order by l.seq desc
   limit 20
$$;

-- Public numbers for the page and the envelope image.
create function public.public_stats()
returns table (
  paused boolean,
  reads_by_owner bigint,
  chain_length bigint,
  head_seq bigint,
  head_sealed_at timestamptz,
  head_hash text,
  last_opened_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.paused,
         (select count(*) from private.admin_reads),
         (select count(*) from public.chain_links),
         cs.head_seq,
         h.sealed_at,
         h.hash,
         (select max(opened_at) from public.chain_links)
    from private.settings s
    cross join private.chain_state cs
    left join public.chain_links h on h.seq = cs.head_seq
   where s.id = 1 and cs.id = 1
$$;

-- ---------------------------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------------------------

-- Only the one person who received a letter can report it, within 30 days of opening it.
create function public.open_report(p_reporter uuid, p_seq bigint, p_reason text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_letter private.letters%rowtype;
  v_id bigint;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if char_length(v_reason) = 0 then raise exception 'reason_required'; end if;
  if char_length(v_reason) > 500 then raise exception 'reason_too_long'; end if;
  select * into v_letter from private.letters where seq = p_seq for update;
  if not found or v_letter.opened_by is distinct from p_reporter then
    raise exception 'not_your_letter';
  end if;
  if v_letter.ciphertext is null or v_letter.opened_at < now() - interval '30 days' then
    raise exception 'too_late';
  end if;
  if exists (select 1 from private.reports where seq = p_seq) then
    raise exception 'already_reported';
  end if;
  insert into private.reports (seq, reporter_id, reason) values (p_seq, p_reporter, v_reason)
  returning id into v_id;
  update private.letters set held = true where seq = p_seq;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Owner tools. Every function re-checks that the caller is an admin, and none of them can reach
-- the text of a letter that has not been reported.
-- ---------------------------------------------------------------------------------------------

create function private.assert_admin(p_admin uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_admin is null or not exists (select 1 from private.admins where user_id = p_admin) then
    raise exception 'not_admin';
  end if;
end
$$;

create function public.admin_check(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and exists (select 1 from private.admins where user_id = p_user)
$$;

create function public.admin_list_reports(p_admin uuid)
returns table (
  id bigint,
  seq bigint,
  reason text,
  created_at timestamptz,
  status text,
  letter_available boolean,
  sealed_at timestamptz,
  opened_at timestamptz,
  times_read bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.assert_admin(p_admin);
  return query
    select r.id, r.seq, r.reason, r.created_at, r.status,
           l.ciphertext is not null, c.sealed_at, c.opened_at,
           (select count(*) from private.admin_reads a where a.report_id = r.id)
      from private.reports r
      join private.letters l on l.seq = r.seq
      join public.chain_links c on c.seq = r.seq
     order by (r.status = 'open') desc, r.created_at desc
     limit 200;
end
$$;

-- Returns a reported letter's ciphertext and logs the read first, in the same transaction.
create function public.admin_read(p_admin uuid, p_report_id bigint)
returns table (
  seq bigint,
  ciphertext text,
  iv text,
  writer_id uuid,
  screening jsonb,
  sealed_at timestamptz,
  opened_at timestamptz,
  report_reason text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_report private.reports%rowtype;
begin
  perform private.assert_admin(p_admin);
  select * into v_report from private.reports where id = p_report_id;
  if not found or v_report.status not in ('open', 'actioned') then
    raise exception 'no_open_report';
  end if;
  if not exists (
    select 1 from private.letters l where l.seq = v_report.seq and l.ciphertext is not null
  ) then
    raise exception 'letter_gone';
  end if;
  insert into private.admin_reads (seq, report_id, admin_id) values (v_report.seq, v_report.id, p_admin);
  return query
    select l.seq, l.ciphertext, l.iv, l.writer_id, l.screening, c.sealed_at, c.opened_at, v_report.reason
      from private.letters l
      join public.chain_links c on c.seq = l.seq
     where l.seq = v_report.seq;
end
$$;

create function public.admin_dismiss(p_admin uuid, p_report_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq bigint;
begin
  perform private.assert_admin(p_admin);
  update private.reports set status = 'dismissed'
   where id = p_report_id and status = 'open'
  returning seq into v_seq;
  if v_seq is null then raise exception 'no_open_report'; end if;
  update private.letters set held = false where seq = v_seq;
end
$$;

-- Deletes a reported letter's text now. The link stays in the chain, marked withdrawn.
create function public.admin_withdraw(p_admin uuid, p_report_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq bigint;
begin
  perform private.assert_admin(p_admin);
  update private.reports set status = 'actioned'
   where id = p_report_id and status in ('open', 'actioned')
  returning seq into v_seq;
  if v_seq is null then raise exception 'no_open_report'; end if;
  update private.letters set ciphertext = null, iv = null, held = false where seq = v_seq;
  update public.chain_links set status = 'withdrawn' where seq = v_seq;
end
$$;

-- Blocks the writer of a reported letter (their anonymous session and their IP hash).
create function public.admin_ban(p_admin uuid, p_report_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_report private.reports%rowtype;
  v_letter private.letters%rowtype;
begin
  perform private.assert_admin(p_admin);
  select * into v_report from private.reports where id = p_report_id;
  if not found or v_report.status = 'dismissed' then raise exception 'no_open_report'; end if;
  select * into v_letter from private.letters where seq = v_report.seq;
  if v_letter.writer_id is null and v_letter.ip_hash is null then raise exception 'writer_gone'; end if;
  insert into private.blocklist (writer_id, ip_hash, reason)
  values (v_letter.writer_id, v_letter.ip_hash, 'report ' || v_report.id);
  update private.reports set status = 'actioned' where id = v_report.id;
end
$$;

create function public.admin_set_paused(p_admin uuid, p_paused boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  update private.settings set paused = coalesce(p_paused, false) where id = 1;
  return coalesce(p_paused, false);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Housekeeping (scheduled with pg_cron in a later migration)
-- ---------------------------------------------------------------------------------------------

-- 30 days after a letter is opened, its text and the writer's identifiers are deleted, unless a
-- report is still open. The link in the chain stays.
create function private.purge_letters()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update private.letters
     set ciphertext = null, iv = null, writer_id = null, ip_hash = null, opened_by = null
   where purge_after < now() and not held
     and (ciphertext is not null or writer_id is not null or ip_hash is not null or opened_by is not null);
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

create function private.cleanup_attempts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.attempts where at < now() - interval '1 day';
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Function privileges: nothing here is callable from a browser.
-- ---------------------------------------------------------------------------------------------

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and p.proname in (
         'link_hash', 'content_digest', 'letter_precheck', 'pass_letter', 'seed_genesis',
         'my_letters', 'public_stats', 'open_report', 'assert_admin', 'admin_check',
         'admin_list_reports', 'admin_read', 'admin_dismiss', 'admin_withdraw', 'admin_ban',
         'admin_set_paused', 'purge_letters', 'cleanup_attempts'
       )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end
$$;

grant execute on function public.letter_precheck(uuid, text) to service_role;
grant execute on function public.pass_letter(uuid, text, text, text, integer, jsonb) to service_role;
grant execute on function public.seed_genesis(uuid, text, text, integer, jsonb) to service_role;
grant execute on function public.my_letters(uuid) to service_role;
grant execute on function public.public_stats() to service_role;
grant execute on function public.open_report(uuid, bigint, text) to service_role;
grant execute on function public.admin_check(uuid) to service_role;
grant execute on function public.admin_list_reports(uuid) to service_role;
grant execute on function public.admin_read(uuid, bigint) to service_role;
grant execute on function public.admin_dismiss(uuid, bigint) to service_role;
grant execute on function public.admin_withdraw(uuid, bigint) to service_role;
grant execute on function public.admin_ban(uuid, bigint) to service_role;
grant execute on function public.admin_set_paused(uuid, boolean) to service_role;
