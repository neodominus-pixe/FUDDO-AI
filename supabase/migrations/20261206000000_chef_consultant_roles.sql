-- FUDDO AI chef studio, step 1 of 2: the roles become chef, consultant and admin.
--
--   * 'user' is renamed to 'chef': every existing account, the column default and every role invite follow
--     in place, because a renamed enum value keeps its identity.
--   * 'consultant' is added. Consultants are assigned, never chosen at sign-up: through role_invites, the
--     admin panel, or the Table Editor.
--
-- On its own because Postgres does not let a new enum value be used in the transaction that adds it.
-- Idempotent: safe to run more than once.

do $$
begin
  if exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'user_role' and e.enumlabel = 'user'
  ) then
    alter type public.user_role rename value 'user' to 'chef';
  end if;
end $$;

alter type public.user_role add value if not exists 'consultant';

comment on type public.user_role is 'Account roles: chef (default), consultant, admin.';
comment on column public.profiles.role is 'chef (default), consultant or admin. Pick it from the dropdown, or pre-assign it with role_invites.';
