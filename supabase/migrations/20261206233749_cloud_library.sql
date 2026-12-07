-- Cloud library: each signed-in user's saved builds, plus a daily limit on Opus designs.
--
-- library_items  one row per item (metadata). Deleted items stay as rows with deleted = true
--                so the deletion reaches the user's other devices.
-- storage        bucket "library", one zip per item at <user id>/<item id>.zip
--                (the same format as an exported backup holding one item).
-- design_usage   Opus designs per user per day, changed only by use_design_quota().

-- ---- library items --------------------------------------------------------------

create table public.library_items (
  user_id   uuid   not null default auth.uid() references auth.users (id) on delete cascade,
  id        text   not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name      text   not null check (char_length(name) between 1 and 200),
  created   bigint not null,           -- ms since 1970, from the browser
  modified  bigint not null,           -- ms since 1970; the newest change wins when syncing
  sx        int    not null check (sx between 1 and 1024),
  sy        int    not null check (sy between 1 and 1024),
  sz        int    not null check (sz between 1 and 1024),
  count     int    not null check (count >= 0),
  anchor    jsonb  not null,
  thumb     text   not null default '' check (thumb = '' or (thumb like 'data:image/png;base64,%' and char_length(thumb) < 500000)),
  source    jsonb,
  deleted   boolean not null default false,
  primary key (user_id, id)
);

alter table public.library_items enable row level security;

create policy "Read own library items" on public.library_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Add own library items" on public.library_items
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Change own library items" on public.library_items
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Remove own library items" on public.library_items
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---- item files -----------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('library', 'library', false, 52428800, array['application/zip']);

create policy "Read own library files" on storage.objects
  for select to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Add own library files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Change own library files" on storage.objects
  for update to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Remove own library files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---- Opus design limit ------------------------------------------------------------

create table public.design_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day     date not null,               -- UTC day
  count   int  not null default 0,
  primary key (user_id, day)
);

alter table public.design_usage enable row level security;

-- Users can see their own count; only use_design_quota() changes it.
create policy "Read own design usage" on public.design_usage
  for select to authenticated using (user_id = (select auth.uid()));

-- Uses up one design for the signed-in user, if any are left today.
-- To change the daily limit, change daily_limit here in a new migration.
create function public.use_design_quota()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  daily_limit constant int := 20;
  used int;
begin
  if uid is null then
    raise exception 'Sign in to use Opus designs.' using errcode = '28000';
  end if;
  insert into public.design_usage as u (user_id, day, count)
  values (uid, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update set count = u.count + 1 where u.count < daily_limit
  returning u.count into used;
  if used is null then
    return jsonb_build_object('allowed', false, 'used', daily_limit, 'limit', daily_limit);
  end if;
  return jsonb_build_object('allowed', true, 'used', used, 'limit', daily_limit);
end;
$$;

revoke all on function public.use_design_quota() from public, anon;
grant execute on function public.use_design_quota() to authenticated;
