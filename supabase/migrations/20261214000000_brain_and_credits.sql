-- FUDDO-AI Phase 1: the AI brain's record on each version, the chef's choice of AI, and the credit ledger.
-- Safe to run more than once. Plan: docs/AI_BRAIN_AND_BILLING_PLAN.md, Phase 1.
--
--   versions.ingredients    everything on the plate after this version, bottom up (["Bottom bun", ..., "Top bun"])
--   versions.change_note    what this version changed ("Removed tomato"); null for a new dish
--   versions.provider       which AI made it (claude, openai, gemini, mock) and versions.ai_model which model
--   versions.ai_usage       what the calls used (tokens, images), to measure the real cost per provider
--   versions.build_hold_id  the credits held for its 3D build, settled when the model is stored
--   profiles.ai_provider    the AI the person picked in Settings; null means the first one set up
--
-- Credits are a list of entries that is never edited: grants add, holds and spends take away, a release gives a
-- hold back. The balance is the sum. Only the server writes entries, through the functions below, and each one
-- locks the account's profile row first, so two requests at once can never spend the same credits.
-- Administrators are never charged, but their use is recorded and capped by a daily safety ceiling.

-- ---------------------------------------------------------------------------
-- What each version records
-- ---------------------------------------------------------------------------

alter table public.versions add column if not exists ingredients   jsonb not null default '[]'::jsonb;
alter table public.versions add column if not exists change_note   text;
alter table public.versions add column if not exists provider      text;
alter table public.versions add column if not exists ai_model      text;
alter table public.versions add column if not exists ai_usage      jsonb;
alter table public.versions add column if not exists build_hold_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'versions_ingredients_list') then
    alter table public.versions add constraint versions_ingredients_list check (jsonb_typeof(ingredients) = 'array' and jsonb_array_length(ingredients) <= 30);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'versions_change_note_length') then
    alter table public.versions add constraint versions_change_note_length check (change_note is null or char_length(change_note) <= 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'versions_provider_known') then
    alter table public.versions add constraint versions_provider_known check (provider is null or provider in ('claude', 'openai', 'gemini', 'mock'));
  end if;
end $$;
-- Versions stay server-written: chefs still update only transform and approval (granted in the chef studio migration).

-- ---------------------------------------------------------------------------
-- The chef's choice of AI
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists ai_provider text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_ai_provider_known') then
    alter table public.profiles add constraint profiles_ai_provider_known check (ai_provider is null or ai_provider in ('claude', 'openai', 'gemini'));
  end if;
end $$;
grant update (ai_provider) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Credit prices and limits (placeholders until prices are set: see the plan's Phase 4)
-- ---------------------------------------------------------------------------

create table if not exists public.credit_settings (
  key   text primary key check (key in ('cost.message', 'cost.image', 'cost.build', 'admin.daily_ceiling')),
  value integer not null check (value >= 0)
);
insert into public.credit_settings (key, value) values
  ('cost.message', 1), ('cost.image', 5), ('cost.build', 20), ('admin.daily_ceiling', 500)
on conflict (key) do nothing;

alter table public.credit_settings enable row level security;
revoke all on public.credit_settings from anon, authenticated;
-- Everyone signed in may read the prices (the studio shows what a 3D build costs). Only the server changes them.
grant select on public.credit_settings to authenticated;
drop policy if exists credit_settings_read on public.credit_settings;
create policy credit_settings_read on public.credit_settings for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- The ledger
-- ---------------------------------------------------------------------------

create table if not exists public.credit_entries (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (kind in ('grant', 'hold', 'release', 'spend')),
  amount      integer not null,
  -- A release or a spend closes the hold it names.
  hold_id     uuid references public.credit_entries (id) on delete cascade,
  reason      text not null default '' check (char_length(reason) <= 200),
  -- The dish or version an entry is about. Not a foreign key: the ledger outlives deleted dishes.
  ref_id      uuid,
  -- Who granted the credits (an administrator), for the audit trail.
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  check ((kind in ('grant', 'release') and amount >= 0) or (kind in ('hold', 'spend') and amount <= 0)),
  check ((kind in ('release', 'spend')) = (hold_id is not null))
);
create index if not exists credit_entries_account_idx on public.credit_entries (account_id, created_at);
-- A hold is released once and spent once, however many requests try.
create unique index if not exists credit_entries_release_once on public.credit_entries (hold_id) where kind = 'release';
create unique index if not exists credit_entries_spend_once on public.credit_entries (hold_id) where kind = 'spend';

-- Entries are never edited. (They go only when their account is removed.)
create or replace function public.credit_entries_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'Credit entries cannot be changed.' using errcode = 'FC009';
end $$;
drop trigger if exists fuddo_credit_entries_append_only on public.credit_entries;
create trigger fuddo_credit_entries_append_only before update on public.credit_entries
  for each row execute function public.credit_entries_append_only();

alter table public.credit_entries enable row level security;
revoke all on public.credit_entries from anon, authenticated;
grant select on public.credit_entries to authenticated;
drop policy if exists credit_entries_own on public.credit_entries;
create policy credit_entries_own on public.credit_entries for select to authenticated
  using (account_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- The four operations. Server only (service role): nobody signed in can call them.
-- ---------------------------------------------------------------------------

create or replace function public.credit_balance(p_account uuid) returns integer
language sql stable security definer set search_path = public as
$$ select coalesce(sum(amount), 0)::integer from public.credit_entries where account_id = p_account $$;

-- Every account's balance, for the admin dashboard.
create or replace function public.credit_balances() returns table (account_id uuid, balance integer)
language sql stable security definer set search_path = public as
$$ select account_id, coalesce(sum(amount), 0)::integer from public.credit_entries group by account_id $$;

-- Holds credits before paid work. Refuses when the balance is too low (an administrator: when today's use would
-- pass the daily ceiling). Returns the hold, to settle or release afterwards.
create or replace function public.credit_hold(p_account uuid, p_amount integer, p_reason text, p_ref uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_role    public.user_role;
  v_have    integer;
  v_ceiling integer;
  v_id      uuid;
begin
  if p_amount is null or p_amount < 0 then raise exception 'A hold cannot be negative.' using errcode = '22023'; end if;
  -- One request at a time per account from here on: the second waits, then sees the first one's hold.
  select role into v_role from public.profiles where id = p_account for update;
  if not found then raise exception 'No such account.' using errcode = '22023'; end if;

  if v_role = 'admin' then
    select value into v_ceiling from public.credit_settings where key = 'admin.daily_ceiling';
    -- shortcut: "today" is UTC, and a hold from yesterday released today counts as today's; fine for a safety cap.
    select coalesce(-sum(amount), 0) into v_have from public.credit_entries
      where account_id = p_account and kind <> 'grant' and created_at >= date_trunc('day', now());
    if v_have + p_amount > coalesce(v_ceiling, 0) then
      raise exception 'The daily safety limit for administrators is reached.' using errcode = 'FC002';
    end if;
  else
    select coalesce(sum(amount), 0) into v_have from public.credit_entries where account_id = p_account;
    if v_have < p_amount then raise exception 'Not enough credits.' using errcode = 'FC001'; end if;
  end if;

  insert into public.credit_entries (account_id, kind, amount, reason, ref_id)
    values (p_account, 'hold', -p_amount, left(coalesce(p_reason, ''), 200), p_ref)
    returning id into v_id;
  return v_id;
end $$;

-- Closes a hold with what the work really cost (never more than was held). Settling twice changes nothing.
create or replace function public.credit_settle(p_hold uuid, p_amount integer) returns void
language plpgsql security definer set search_path = public as $$
declare h public.credit_entries;
begin
  select * into h from public.credit_entries where id = p_hold and kind = 'hold' for update;
  if not found then raise exception 'No such hold.' using errcode = '22023'; end if;
  if exists (select 1 from public.credit_entries where hold_id = p_hold) then return; end if;
  insert into public.credit_entries (account_id, kind, amount, hold_id, reason, ref_id)
    values (h.account_id, 'release', -h.amount, p_hold, h.reason, h.ref_id),
           (h.account_id, 'spend', -least(greatest(coalesce(p_amount, 0), 0), -h.amount), p_hold, h.reason, h.ref_id);
end $$;

-- Gives a hold back in full: the work failed or never started. Releasing twice changes nothing.
create or replace function public.credit_release(p_hold uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h public.credit_entries;
begin
  select * into h from public.credit_entries where id = p_hold and kind = 'hold' for update;
  if not found then return; end if;
  if exists (select 1 from public.credit_entries where hold_id = p_hold) then return; end if;
  insert into public.credit_entries (account_id, kind, amount, hold_id, reason, ref_id)
    values (h.account_id, 'release', -h.amount, p_hold, h.reason, h.ref_id);
end $$;

-- Adds credits to an account. The server calls it after checking the caller is an administrator.
create or replace function public.credit_grant(p_account uuid, p_amount integer, p_note text, p_by uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then raise exception 'Grant between 1 and 1,000,000 credits.' using errcode = '22023'; end if;
  perform 1 from public.profiles where id = p_account for update;
  if not found then raise exception 'No such account.' using errcode = '22023'; end if;
  insert into public.credit_entries (account_id, kind, amount, reason, created_by)
    values (p_account, 'grant', p_amount, left(coalesce(p_note, ''), 200), p_by)
    returning id into v_id;
  return v_id;
end $$;

revoke all on function public.credit_balance(uuid), public.credit_balances(), public.credit_hold(uuid, integer, text, uuid),
  public.credit_settle(uuid, integer), public.credit_release(uuid), public.credit_grant(uuid, integer, text, uuid)
  from public, anon, authenticated;
grant execute on function public.credit_balance(uuid), public.credit_balances(), public.credit_hold(uuid, integer, text, uuid),
  public.credit_settle(uuid, integer), public.credit_release(uuid), public.credit_grant(uuid, integer, text, uuid)
  to service_role;
