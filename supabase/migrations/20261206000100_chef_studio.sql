-- FUDDO AI chef studio, step 2 of 2: dishes, their chat, their versions, consultants' picks, and the files.
--
-- Who may do what:
--   chef        owns dishes: reads and writes their own dishes and messages, reads and deletes their own
--               versions and may change only a version's transform and approval. Versions themselves (and their
--               image, model and Tripo fields) are written by the server alone, because they cost money.
--   consultant  reads approved versions and their dish's title, and adds or removes their own picks.
--   admin       reads everything.
-- Nobody changes their own role: profiles only grants update (name) (see 20260930000000_fuddo_init.sql).
--
-- Files live in private buckets under <chef id>/<dish id>/...:
--   photos  the chef's reference photos, uploaded by the chef
--   images  the dish images, written by the server
--   models  the 3D models, written by the server
-- A consultant can read an image or model only while the version that points at it is approved.
--
-- Idempotent: safe to run more than once.

-- ---------------------------------------------------------------------------
-- New accounts are chefs
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role public.user_role := 'chef';
begin
  if new.email_confirmed_at is not null then
    select i.role into v_role from public.role_invites i where i.email = lower(new.email);
    v_role := coalesce(v_role, 'chef');
    delete from public.role_invites where email = lower(new.email);
  end if;

  insert into public.profiles (id, name, email, role)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'Chef'), 100),
    new.email,
    v_role
  );
  return new;
end $$;

alter table public.role_invites alter column role set default 'consultant';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.dishes (
  id         uuid primary key default gen_random_uuid(),
  chef_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title      text not null default 'Untitled dish' check (char_length(trim(title)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dishes_chef_idx on public.dishes (chef_id, updated_at desc);

create table if not exists public.messages (
  id         uuid primary key default gen_random_uuid(),
  dish_id    uuid not null references public.dishes (id) on delete cascade,
  sender     text not null check (sender in ('chef', 'assistant')),
  text       text not null default '' check (char_length(text) <= 4000),
  photo_path text check (photo_path is null or char_length(photo_path) <= 300),
  created_at timestamptz not null default now(),
  check (text <> '' or photo_path is not null)
);
create index if not exists messages_dish_idx on public.messages (dish_id, created_at);

create table if not exists public.versions (
  id            uuid primary key default gen_random_uuid(),
  dish_id       uuid not null references public.dishes (id) on delete cascade,
  parent_id     uuid references public.versions (id) on delete set null,
  number        integer not null check (number > 0),
  prompt        text not null default '' check (char_length(prompt) <= 4000),
  image_path    text,
  model_path    text,
  tripo_task_id text,
  status        text not null default 'image_ready' check (status in ('image_ready', 'generating', 'ready', 'failed')),
  error         text,
  transform     jsonb not null default '{}'::jsonb check (jsonb_typeof(transform) = 'object'),
  approved_at   timestamptz,
  created_at    timestamptz not null default now(),
  unique (dish_id, number),
  -- Only a finished 3D model can be approved for consultants.
  check (approved_at is null or (status = 'ready' and model_path is not null))
);
create index if not exists versions_approved_idx on public.versions (approved_at) where approved_at is not null;

create table if not exists public.picks (
  id            uuid primary key default gen_random_uuid(),
  version_id    uuid not null references public.versions (id) on delete cascade,
  consultant_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  unique (version_id, consultant_id)
);
create index if not exists picks_consultant_idx on public.picks (consultant_id);

-- ---------------------------------------------------------------------------
-- Integrity
-- ---------------------------------------------------------------------------

create or replace function public.dishes_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists fuddo_dishes_touch on public.dishes;
create trigger fuddo_dishes_touch before update on public.dishes
  for each row execute function public.dishes_touch();

-- A version continues from another version of the same dish, never from someone else's.
create or replace function public.versions_guard() returns trigger
language plpgsql as $$
begin
  if new.parent_id is not null and not exists (
    select 1 from public.versions p where p.id = new.parent_id and p.dish_id = new.dish_id
  ) then
    raise exception 'A version can only continue from a version of the same dish.' using errcode = 'PT400';
  end if;
  return new;
end $$;

drop trigger if exists fuddo_versions_guard on public.versions;
create trigger fuddo_versions_guard before insert or update of parent_id, dish_id on public.versions
  for each row execute function public.versions_guard();

-- ---------------------------------------------------------------------------
-- Helpers for the policies. security definer, so a policy on one table can ask about another without the two
-- tables' policies calling each other in a loop.
-- ---------------------------------------------------------------------------

create or replace function public.has_role(p_role public.user_role) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = p_role and not disabled) $$;

create or replace function public.owns_dish(p_dish uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select public.has_role('chef') and exists (select 1 from public.dishes where id = p_dish and chef_id = auth.uid()) $$;

create or replace function public.dish_is_approved(p_dish uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.versions where dish_id = p_dish and approved_at is not null) $$;

-- Is this stored file the image or model of an approved version?
create or replace function public.file_is_approved(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.versions
    where approved_at is not null
      and ((p_bucket = 'images' and image_path = p_name) or (p_bucket = 'models' and model_path = p_name))
  )
$$;

revoke all on function public.has_role(public.user_role) from public, anon;
revoke all on function public.owns_dish(uuid) from public, anon;
revoke all on function public.dish_is_approved(uuid) from public, anon;
revoke all on function public.file_is_approved(text, text) from public, anon;
grant execute on function public.has_role(public.user_role) to authenticated;
grant execute on function public.owns_dish(uuid) to authenticated;
grant execute on function public.dish_is_approved(uuid) to authenticated;
grant execute on function public.file_is_approved(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.dishes   enable row level security;
alter table public.messages enable row level security;
alter table public.versions enable row level security;
alter table public.picks    enable row level security;

revoke all on public.dishes, public.messages, public.versions, public.picks from anon;

-- Dishes: a chef creates, reads, renames and deletes their own. The owner never changes.
revoke update on public.dishes from authenticated;
grant update (title) on public.dishes to authenticated;

drop policy if exists dishes_chef on public.dishes;
create policy dishes_chef on public.dishes for all to authenticated
  using (chef_id = auth.uid() and public.has_role('chef'))
  with check (chef_id = auth.uid() and public.has_role('chef'));

drop policy if exists dishes_consultant_select on public.dishes;
create policy dishes_consultant_select on public.dishes for select to authenticated
  using (public.has_role('consultant') and public.dish_is_approved(id));

drop policy if exists dishes_admin_select on public.dishes;
create policy dishes_admin_select on public.dishes for select to authenticated using (public.is_admin());

-- Messages: the chef's own chat. Written once, never edited. A photo must be in the chef's own folder.
revoke update on public.messages from authenticated;

drop policy if exists messages_chef on public.messages;
create policy messages_chef on public.messages for all to authenticated
  using (public.owns_dish(dish_id))
  with check (public.owns_dish(dish_id) and (photo_path is null or split_part(photo_path, '/', 1) = auth.uid()::text));

drop policy if exists messages_admin_select on public.messages;
create policy messages_admin_select on public.messages for select to authenticated using (public.is_admin());

-- Versions: created by the server only. The chef reads and deletes their own and sets transform and approval.
revoke insert, update on public.versions from authenticated;
grant update (transform, approved_at) on public.versions to authenticated;

drop policy if exists versions_chef_select on public.versions;
create policy versions_chef_select on public.versions for select to authenticated using (public.owns_dish(dish_id));

drop policy if exists versions_chef_update on public.versions;
create policy versions_chef_update on public.versions for update to authenticated
  using (public.owns_dish(dish_id)) with check (public.owns_dish(dish_id));

drop policy if exists versions_chef_delete on public.versions;
create policy versions_chef_delete on public.versions for delete to authenticated using (public.owns_dish(dish_id));

drop policy if exists versions_consultant_select on public.versions;
create policy versions_consultant_select on public.versions for select to authenticated
  using (public.has_role('consultant') and approved_at is not null);

drop policy if exists versions_admin_select on public.versions;
create policy versions_admin_select on public.versions for select to authenticated using (public.is_admin());

-- Picks: a consultant picks approved versions and can take a pick back. The chef sees the picks on their dishes.
revoke update on public.picks from authenticated;

drop policy if exists picks_consultant on public.picks;
create policy picks_consultant on public.picks for all to authenticated
  using (consultant_id = auth.uid() and public.has_role('consultant'))
  with check (
    consultant_id = auth.uid() and public.has_role('consultant')
    and exists (select 1 from public.versions v where v.id = version_id and v.approved_at is not null)
  );

drop policy if exists picks_chef_select on public.picks;
create policy picks_chef_select on public.picks for select to authenticated
  using (exists (select 1 from public.versions v where v.id = version_id and public.owns_dish(v.dish_id)));

drop policy if exists picks_admin_select on public.picks;
create policy picks_admin_select on public.picks for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('photos', 'photos', false, 12582912,  array['image/jpeg', 'image/png', 'image/webp']),
  ('images', 'images', false, 20971520,  array['image/png', 'image/jpeg', 'image/webp']),
  ('models', 'models', false, 104857600, array['model/gltf-binary', 'application/octet-stream'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- The chef uploads, reads and deletes their own photos.
drop policy if exists photos_chef_insert on storage.objects;
create policy photos_chef_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text and public.has_role('chef'));

drop policy if exists photos_chef_delete on storage.objects;
create policy photos_chef_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text and public.has_role('chef'));

-- The chef reads everything in their own folders; images and models are written by the server alone.
drop policy if exists studio_chef_select on storage.objects;
create policy studio_chef_select on storage.objects for select to authenticated
  using (bucket_id in ('photos', 'images', 'models') and (storage.foldername(name))[1] = auth.uid()::text and public.has_role('chef'));

-- A consultant reads the image and model of an approved version, and nothing else.
drop policy if exists studio_consultant_select on storage.objects;
create policy studio_consultant_select on storage.objects for select to authenticated
  using (bucket_id in ('images', 'models') and public.has_role('consultant') and public.file_is_approved(bucket_id, name));

drop policy if exists studio_admin_select on storage.objects;
create policy studio_admin_select on storage.objects for select to authenticated
  using (bucket_id in ('photos', 'images', 'models') and public.is_admin());
