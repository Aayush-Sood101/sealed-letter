-- The chain, its access rules, reports, owner tools and housekeeping.
-- Writers are fixed UUIDs; ciphertexts are placeholder base64 strings (the database never sees
-- plaintext, so it doesn't matter what they decode to).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ----- access rules ---------------------------------------------------------------------------

select ok(has_table_privilege('anon', 'public.chain_links', 'select'), 'anon can read the chain');
select ok(not has_table_privilege('anon', 'public.chain_links', 'insert'), 'anon cannot add links');
select ok(not has_table_privilege('authenticated', 'public.chain_links', 'update'),
  'signed-in users cannot edit links');
select ok(not has_schema_privilege('anon', 'private', 'usage'), 'anon cannot reach the private schema');
select ok(not has_schema_privilege('authenticated', 'private', 'usage'),
  'signed-in users cannot reach the private schema');
select is(
  (select count(*)::int from pg_tables where schemaname in ('public', 'private') and not rowsecurity),
  0, 'row level security is on for every table');
select is(
  (select count(*)::int
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and (has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute'))),
  0, 'no function is callable by browser roles');
select ok(has_function_privilege('service_role',
  'public.pass_letter(uuid,text,text,text,integer,jsonb)', 'execute'), 'service_role can pass letters');
select ok(exists (select 1 from pg_publication_tables
  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chain_links'),
  'the chain is published to Realtime');
select ok(not exists (select 1 from pg_publication_tables
  where pubname = 'supabase_realtime' and schemaname = 'private'),
  'no private table is published to Realtime');

set local role anon;
select throws_ok('select * from private.letters', '42501', null, 'anon cannot read letters');
select lives_ok('select * from public.chain_links', 'anon can select from the chain');
select throws_ok($$select * from public.pass_letter(gen_random_uuid(), 'x', 'eA==', 'eQ==', 1, '{}')$$,
  '42501', null, 'anon cannot call pass_letter');
reset role;

set local role authenticated;
select throws_ok('select * from private.reports', '42501', null, 'signed-in users cannot read reports');
select throws_ok('select * from private.admin_reads', '42501', null, 'signed-in users cannot read the audit log');
select throws_ok($$select * from public.admin_read(gen_random_uuid(), 1)$$, '42501', null,
  'signed-in users cannot call admin functions');
reset role;

-- ----- an empty chain -------------------------------------------------------------------------

select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-00000000000a', 'ip-a'), 'chain_empty',
  'precheck reports an empty chain');
select throws_ok(
  $$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000a', 'ip-a', 'eA==', 'eQ==', 1, '{}')$$,
  'P0001', 'chain_empty', 'nothing to swap before letter #1');

-- ----- letter #1 ------------------------------------------------------------------------------

select is(public.seed_genesis('aaaaaaaa-0000-0000-0000-0000000000ad', 'Y3QwMQ==', 'aXYwMQ==', 20,
  '{"verdict":"pass"}'), 1::bigint, 'letter #1 is sealed');
select throws_ok($$select public.seed_genesis(null, 'eA==', 'eQ==', 1, '{}')$$, 'P0001',
  'chain_not_empty', 'letter #1 can only be written once');
select is((select prev_hash from public.chain_links where seq = 1), repeat('0', 64),
  'letter #1 links to 64 zeros');
select is((select hash from public.chain_links where seq = 1),
  (select private.link_hash(prev_hash, seq, sealed_at, content_digest) from public.chain_links where seq = 1),
  'letter #1 hash verifies');
select is((select content_digest from public.chain_links where seq = 1),
  encode(extensions.digest('aXYwMQ==.Y3QwMQ==', 'sha256'), 'hex'),
  'the content digest covers the nonce and the ciphertext');
select is((select sealed_at from public.chain_links where seq = 1),
  date_trunc('milliseconds', (select sealed_at from public.chain_links where seq = 1)),
  'timestamps are stored to the millisecond');

-- ----- passing letters ------------------------------------------------------------------------

select results_eq(
  $$select received_seq, received_ciphertext, received_iv, new_seq
      from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000a', 'ip-a', 'Y3QwMg==', 'aXYwMg==', 30, '{}')$$,
  $$values (1::bigint, 'Y3QwMQ=='::text, 'aXYwMQ=='::text, 2::bigint)$$,
  'writer A receives letter #1 and seals #2');
select is((select status from public.chain_links where seq = 1), 'opened', 'letter #1 is now opened');
select is((select opened_by from private.letters where seq = 1), 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
  'letter #1 records its one reader');
select ok((select purge_after > now() + interval '29 days' from private.letters where seq = 1),
  'letter #1 will be deleted 30 days after opening');
select is((select prev_hash from public.chain_links where seq = 2),
  (select hash from public.chain_links where seq = 1), 'link #2 points at link #1');

select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-00000000000a', 'ip-a'), 'own_letter',
  'precheck: your letter is still the head');
select throws_ok(
  $$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000a', 'ip-a2', 'eA==', 'eQ==', 1, '{}')$$,
  'P0001', 'own_letter', 'nobody receives their own letter');

select results_eq(
  $$select received_seq from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000b', 'ip-b', 'Y3QwMw==', 'aXYwMw==', 5, '{}')$$,
  $$values (2::bigint)$$, 'writer B receives A''s letter');
select results_eq(
  $$select received_seq from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000c', 'ip-c', 'Y3QwNA==', 'aXYwNA==', 5, '{}')$$,
  $$values (3::bigint)$$, 'writer C receives B''s letter');
select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-00000000000b', 'ip-b9'), 'limit_writer',
  'precheck: one letter per session per day');
select throws_ok(
  $$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000b', 'ip-b9', 'eA==', 'eQ==', 1, '{}')$$,
  'P0001', 'limit_writer', 'a second letter from the same session is refused');

-- three letters per IP per day
select lives_ok($$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000d', 'ip-x', 'Y3QwNQ==', 'aXYwNQ==', 5, '{}')$$, 'D passes');
select lives_ok($$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000e', 'ip-x', 'Y3QwNg==', 'aXYwNg==', 5, '{}')$$, 'E passes');
select lives_ok($$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-00000000000f', 'ip-x', 'Y3QwNw==', 'aXYwNw==', 5, '{}')$$, 'F passes');
select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-000000000010', 'ip-x'), 'limit_ip',
  'precheck: three letters per IP per day');
select throws_ok(
  $$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-000000000010', 'ip-x', 'eA==', 'eQ==', 1, '{}')$$,
  'P0001', 'limit_ip', 'a fourth letter from the same IP is refused');

-- pause and blocklist
update private.settings set paused = true where id = 1;
select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-000000000011', 'ip-h'), 'paused', 'precheck: paused');
select throws_ok(
  $$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-000000000011', 'ip-h', 'eA==', 'eQ==', 1, '{}')$$,
  'P0001', 'paused', 'a paused desk accepts nothing');
update private.settings set paused = false where id = 1;

insert into private.blocklist (ip_hash, reason) values ('ip-bad', 'test');
select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-000000000012', 'ip-bad'), 'blocked', 'precheck: blocked IP');
select throws_ok(
  $$select * from public.pass_letter('aaaaaaaa-0000-0000-0000-000000000012', 'ip-bad', 'eA==', 'eQ==', 1, '{}')$$,
  'P0001', 'blocked', 'a blocked IP cannot write');

-- attempts per hour
insert into private.attempts (ip_hash) select 'ip-spam' from generate_series(1, 10);
select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-000000000013', 'ip-spam'), 'limit_attempts',
  'precheck: too many attempts from one IP');

select is((select head_seq from private.chain_state), 7::bigint, 'the head is letter #7');
select is(
  (select count(*)::int
     from public.chain_links c
     left join public.chain_links p on p.seq = c.seq - 1
    where c.hash <> private.link_hash(c.prev_hash, c.seq, c.sealed_at, c.content_digest)
       or (c.seq > 1 and c.prev_hash is distinct from p.hash)),
  0, 'every link in the chain verifies');
select is((select count(*)::int from public.chain_links where status = 'sealed'), 1,
  'exactly one letter is sealed at a time');

select results_eq(
  $$select seq, role from public.my_letters('aaaaaaaa-0000-0000-0000-00000000000a')$$,
  $$values (2::bigint, 'wrote'::text), (1::bigint, 'received'::text)$$,
  'my_letters lists what a session wrote and received');
select is((select reportable from public.my_letters('aaaaaaaa-0000-0000-0000-00000000000a') where seq = 1),
  true, 'the letter A received is reportable');

-- ----- reports --------------------------------------------------------------------------------

select throws_ok($$select public.open_report('aaaaaaaa-0000-0000-0000-00000000000b', 1, 'rude')$$,
  'P0001', 'not_your_letter', 'only the reader can report a letter');
select throws_ok($$select public.open_report('aaaaaaaa-0000-0000-0000-00000000000a', 1, '   ')$$,
  'P0001', 'reason_required', 'a report needs a reason');
select throws_ok($$select public.open_report('aaaaaaaa-0000-0000-0000-00000000000a', 7, 'x')$$,
  'P0001', 'not_your_letter', 'a sealed letter cannot be reported');
select ok(public.open_report('aaaaaaaa-0000-0000-0000-00000000000a', 1, 'It was abusive') > 0,
  'the reader reports letter #1');
select is((select held from private.letters where seq = 1), true, 'a reported letter is held');
select throws_ok($$select public.open_report('aaaaaaaa-0000-0000-0000-00000000000a', 1, 'again')$$,
  'P0001', 'already_reported', 'a letter is reported once');

-- ----- owner tools ----------------------------------------------------------------------------

insert into private.admins (user_id) values ('aaaaaaaa-0000-0000-0000-0000000000ad');

select is(public.admin_check('aaaaaaaa-0000-0000-0000-0000000000ad'), true, 'the owner is an admin');
select is(public.admin_check('aaaaaaaa-0000-0000-0000-00000000000a'), false, 'a visitor is not');
select throws_ok(
  $$select * from public.admin_read('aaaaaaaa-0000-0000-0000-00000000000a', (select id from private.reports where seq = 1))$$,
  'P0001', 'not_admin', 'a visitor cannot read reported letters');
select throws_ok($$select * from public.admin_list_reports(null)$$, 'P0001', 'not_admin',
  'no admin, no report list');
select throws_ok($$select * from public.admin_read('aaaaaaaa-0000-0000-0000-0000000000ad', 999999)$$,
  'P0001', 'no_open_report', 'the owner cannot read a letter without a report');

select is((select reads_by_owner from public.public_stats()), 0::bigint, 'no reads yet');
select results_eq(
  $$select seq, ciphertext, writer_id from public.admin_read('aaaaaaaa-0000-0000-0000-0000000000ad', (select id from private.reports where seq = 1))$$,
  $$values (1::bigint, 'Y3QwMQ=='::text, 'aaaaaaaa-0000-0000-0000-0000000000ad'::uuid)$$,
  'the owner can read a reported letter');
select is((select count(*)::int from private.admin_reads), 1, 'the read is logged');
select is((select reads_by_owner from public.public_stats()), 1::bigint, 'the public count goes up');

select lives_ok($$select public.admin_dismiss('aaaaaaaa-0000-0000-0000-0000000000ad', (select id from private.reports where seq = 1))$$,
  'the owner dismisses the report');
select is((select held from private.letters where seq = 1), false, 'a dismissed letter is no longer held');
select throws_ok(
  $$select * from public.admin_read('aaaaaaaa-0000-0000-0000-0000000000ad', (select id from private.reports where seq = 1))$$,
  'P0001', 'no_open_report', 'a dismissed report no longer unlocks the letter');

-- B reports letter #2 (written by A); the owner bans A and withdraws the letter.
select ok(public.open_report('aaaaaaaa-0000-0000-0000-00000000000b', 2, 'Spam') > 0, 'B reports letter #2');
select lives_ok($$select public.admin_ban('aaaaaaaa-0000-0000-0000-0000000000ad', (select id from private.reports where seq = 2))$$,
  'the owner bans the writer');
select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-00000000000a', 'ip-new'), 'blocked',
  'the banned session is refused');
select is(public.letter_precheck('aaaaaaaa-0000-0000-0000-0000000000ff', 'ip-a'), 'blocked',
  'the banned IP is refused');
select lives_ok($$select public.admin_withdraw('aaaaaaaa-0000-0000-0000-0000000000ad', (select id from private.reports where seq = 2))$$,
  'the owner withdraws the letter');
select is((select ciphertext from private.letters where seq = 2), null, 'a withdrawn letter has no text');
select is((select status from public.chain_links where seq = 2), 'withdrawn', 'the link says withdrawn');
select is(
  (select count(*)::int from public.chain_links c
    where c.hash <> private.link_hash(c.prev_hash, c.seq, c.sealed_at, c.content_digest)),
  0, 'withdrawing keeps the chain intact');
select throws_ok($$select public.admin_set_paused('aaaaaaaa-0000-0000-0000-00000000000a', true)$$,
  'P0001', 'not_admin', 'a visitor cannot pause the desk');
select is(public.admin_set_paused('aaaaaaaa-0000-0000-0000-0000000000ad', true), true, 'the owner can pause');
select is((select paused from public.public_stats()), true, 'the pause is public');
select is(public.admin_set_paused('aaaaaaaa-0000-0000-0000-0000000000ad', false), false, 'and unpause');

-- ----- housekeeping ---------------------------------------------------------------------------

-- letter #3 (opened by C) is past its 30 days; letter #4 (opened by D) is too, but reported.
update private.letters set purge_after = now() - interval '1 day' where seq in (3, 4);
select ok(public.open_report('aaaaaaaa-0000-0000-0000-00000000000d', 4, 'Threat') > 0, 'D reports letter #4');
select is(private.purge_letters(), 1, 'one letter is purged');
select results_eq(
  $$select ciphertext, iv, writer_id, ip_hash, opened_by from private.letters where seq = 3$$,
  $$values (null::text, null::text, null::uuid, null::text, null::uuid)$$,
  'a purged letter keeps no text and no identifiers');
select is((select count(*)::int from public.chain_links where seq = 3), 1, 'its link stays in the chain');
select isnt((select ciphertext from private.letters where seq = 4), null, 'a held letter is not purged');

insert into private.attempts (ip_hash, at) values ('ip-old', now() - interval '2 days');
select ok(private.cleanup_attempts() >= 1, 'old attempts are cleaned up');
select is((select count(*)::int from private.attempts where ip_hash = 'ip-old'), 0, 'and gone');

select * from finish();
rollback;
