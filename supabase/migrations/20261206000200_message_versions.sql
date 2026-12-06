-- FUDDO AI chef studio: an assistant message can present a version (the dish image it just made), so the chat
-- can show that image with its "Build 3D model" and "Change it" buttons. Written by the server only.
-- Idempotent: safe to run more than once.

alter table public.messages add column if not exists version_id uuid references public.versions (id) on delete set null;

-- A chef's own messages never point at a version; the column is the server's (service role bypasses RLS).
drop policy if exists messages_chef on public.messages;
create policy messages_chef on public.messages for all to authenticated
  using (public.owns_dish(dish_id))
  with check (
    public.owns_dish(dish_id)
    and sender = 'chef'
    and version_id is null
    and (photo_path is null or split_part(photo_path, '/', 1) = auth.uid()::text)
  );
