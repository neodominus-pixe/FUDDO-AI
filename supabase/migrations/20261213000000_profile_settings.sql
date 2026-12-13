-- FUDDO AI: the Settings > Profile screen. A person's name is now a first and a last name, they can pick a
-- username, and they can have a profile photo.
--
--   first_name, last_name   1 to 50 characters each. `name` (shown across the app) is kept in step with them by
--                           a trigger, so everything that reads `name` keeps working.
--   username                optional; 3 to 30 of a-z 0-9 . _ , unique however it is capitalised.
--   avatar_path             the photo's path in the public `media` bucket, under the person's own folder
--                           (media/<id>/...). A path, not a URL, so it works on any host, local or hosted.
--
-- People may change these on their own row; role, status and email still change only through admin functions.
-- Idempotent: safe to run more than once.

alter table public.profiles add column if not exists first_name  text;
alter table public.profiles add column if not exists last_name   text;
alter table public.profiles add column if not exists username    text;
alter table public.profiles add column if not exists avatar_path text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_name_parts') then
    alter table public.profiles add constraint profiles_name_parts check (
      (first_name is null or char_length(trim(first_name)) between 1 and 50) and
      (last_name is null or char_length(trim(last_name)) between 1 and 50)
    );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_username_shape') then
    alter table public.profiles add constraint profiles_username_shape check (username is null or username ~ '^[a-z0-9._]{3,30}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_avatar_path_shape') then
    alter table public.profiles add constraint profiles_avatar_path_shape check (
      avatar_path is null or (avatar_path ~ '^[0-9a-f-]{36}/avatar-[0-9a-f-]{36}\.(jpg|png|webp)$' and split_part(avatar_path, '/', 1) = id::text)
    );
  end if;
end $$;

create unique index if not exists profiles_username_key on public.profiles (lower(username)) where username is not null;

-- Existing people: the first word of their name is the first name, the rest the last name.
update public.profiles
   set first_name = left(split_part(trim(name), ' ', 1), 50),
       last_name  = nullif(left(trim(substr(trim(name), char_length(split_part(trim(name), ' ', 1)) + 1)), 50), '')
 where first_name is null;

-- `name` follows the two parts whenever they change, so the rest of the app needs no change. A new account arrives
-- with just `name` (sign-up and the admin panel ask for one name), so on insert it is split the same way as above.
create or replace function public.profiles_compose_name() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.first_name is null then
    new.first_name := left(split_part(trim(new.name), ' ', 1), 50);
    new.last_name  := nullif(left(trim(substr(trim(new.name), char_length(split_part(trim(new.name), ' ', 1)) + 1)), 50), '');
  elsif new.first_name is not null then
    new.name := left(trim(concat_ws(' ', trim(new.first_name), nullif(trim(coalesce(new.last_name, '')), ''))), 100);
  end if;
  return new;
end $$;
drop trigger if exists fuddo_profiles_compose_name on public.profiles;
create trigger fuddo_profiles_compose_name before insert or update of first_name, last_name on public.profiles
  for each row execute function public.profiles_compose_name();

grant update (first_name, last_name, username, avatar_path) on public.profiles to authenticated;
