-- Integrity fixes from the December audit (AUDIT.md):
-- 1. Rate limits count what someone did, not what is still there, so posting
--    and deleting in a loop no longer resets them, and parallel requests can't
--    slip past the check together.
-- 2. Reports that arrive at the same moment are counted one after the other.
-- 3. Two sign-ups racing for one username both get an account.
-- 4. Indexes for searches, inboxes and deletes that scanned whole tables.
-- Nothing here removes data or changes who can read what.

-- ---------------------------------------------------------------------------
-- 1. Rate limits
-- ---------------------------------------------------------------------------
-- Not in an API schema and not granted to anyone: only the trigger touches it.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.recent_writes (
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  created_at timestamptz not null
);

create index recent_writes_user_idx on private.recent_writes (user_id, kind, created_at);
alter table private.recent_writes enable row level security;
revoke all on private.recent_writes from public, anon, authenticated;

create or replace function public.enforce_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  who uuid;
  most int;
  span interval;
  complaint text;
begin
  if tg_table_name = 'posts' then
    who := new.author_id; most := 10; span := interval '1 hour';
    complaint := 'Slow down: you can post 10 flexes an hour.';
  elsif tg_table_name = 'comments' then
    who := new.author_id; most := 30; span := interval '10 minutes';
    complaint := 'Slow down: you can add 30 comments every 10 minutes.';
  elsif tg_table_name = 'likes' then
    who := new.user_id; most := 300; span := interval '1 hour';
    complaint := 'Slow down: you can like 300 flexes an hour.';
  elsif tg_table_name = 'follows' then
    who := new.follower_id; most := 100; span := interval '1 hour';
    complaint := 'Slow down: you can follow 100 people an hour.';
  elsif tg_table_name = 'reports' then
    who := new.reporter_id; most := 20; span := interval '1 day';
    complaint := 'Slow down: you can send 20 reports a day.';
  else
    return new;
  end if;

  -- One write of each kind at a time per person; released when the request ends.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(who::text || tg_table_name, 0));

  -- Entries outside the window are never needed again, so the table stays small.
  delete from private.recent_writes w
    where w.user_id = who and w.kind = tg_table_name and w.created_at <= now() - span;
  if (select count(*) from private.recent_writes w where w.user_id = who and w.kind = tg_table_name) >= most then
    raise exception '%', complaint using errcode = 'P0001';
  end if;
  insert into private.recent_writes (user_id, kind, created_at) values (who, tg_table_name, new.created_at);
  return new;
end;
$$;

revoke execute on function public.enforce_rate_limit() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Reports
-- ---------------------------------------------------------------------------
create or replace function public.hide_reported_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Wait for other reports on this flex, then count with them included.
  -- "no key" because every report already holds a key-share lock on the flex
  -- through its foreign key; a full lock would deadlock two reports.
  perform 1 from public.posts where id = new.post_id for no key update;
  if (
    select count(*)
    from public.reports r
    join public.profiles pr on pr.id = r.reporter_id
    where r.post_id = new.post_id
      and pr.created_at < now() - interval '1 day'
  ) >= 3 then
    update public.posts set hidden = true where id = new.post_id and not hidden;
  end if;
  return null;
end;
$$;

revoke execute on function public.hide_reported_post() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Sign-up
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  wanted text := lower(coalesce(meta ->> 'username', ''));
  display text := left(btrim(coalesce(
    nullif(btrim(meta ->> 'display_name'), ''),
    nullif(btrim(meta ->> 'full_name'), ''),
    nullif(btrim(meta ->> 'name'), ''),
    ''
  )), 50);
  base text;
  final text;
begin
  -- OAuth sign-ups and taken names: derive one and add a short unique tail.
  base := left(regexp_replace(
    lower(coalesce(meta ->> 'user_name', split_part(coalesce(new.email, ''), '@', 1), '')),
    '[^a-z0-9_]', '', 'g'
  ), 14);
  if char_length(base) < 3 then
    base := 'maker';
  end if;

  if wanted ~ '^[a-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles p where p.username = wanted) then
    final := wanted;
  else
    final := base || '_' || substr(replace(new.id::text, '-', ''), 1, 5);
  end if;

  for attempt in 1..5 loop
    begin
      insert into public.profiles (id, username, display_name)
      values (new.id, final, coalesce(nullif(display, ''), final));
      return new;
    exception when unique_violation then
      -- Someone else took the name between the check and the insert.
      final := base || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
    end;
  end loop;
  raise exception 'Could not find a free username.';
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Indexes
-- ---------------------------------------------------------------------------
-- Search looks in these too; one unindexed column makes the whole search a scan.
create index posts_body_trgm_idx on public.posts using gin (body extensions.gin_trgm_ops);
create index profiles_headline_trgm_idx on public.profiles using gin (headline extensions.gin_trgm_ops);

-- Deleting a flex, comment or account looks for the rows that point at it.
create index comments_author_idx on public.comments (author_id);
create index notifications_actor_idx on public.notifications (actor_id);
create index notifications_post_idx on public.notifications (post_id);
create index notifications_comment_idx on public.notifications (comment_id);

-- The unread badge is counted on every visit.
create index notifications_unread_idx on public.notifications (recipient_id) where read_at is null;

-- likes_user_created_idx (user_id, created_at) already answers everything this one did.
drop index if exists public.likes_user_idx;
