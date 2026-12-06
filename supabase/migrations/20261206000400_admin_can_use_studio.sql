-- An administrator can also use the studio as a chef: make dishes, chat, build and approve their own.
--
-- has_role('chef') is true for an admin too. Every studio policy still ties rows to the signed-in person
-- (chef_id = auth.uid(), or a file under their own folder), so an admin's studio holds only their own dishes. What an
-- admin may read across everyone's data is unchanged (the separate *_admin_select policies). Consultants are untouched.
--
-- Idempotent: safe to run more than once.

create or replace function public.has_role(p_role public.user_role) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (
     select 1 from public.profiles
     where id = auth.uid() and not disabled
       and (role = p_role or (p_role = 'chef' and role = 'admin'))
   ) $$;
