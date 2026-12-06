-- FUDDO AI chef studio: what each version's 3D model cost, as Tripo reports it (cost_amount, in USD), so spending
-- can be followed per dish. Written by the server only.
-- Idempotent: safe to run more than once.

alter table public.versions add column if not exists model_cost_usd numeric(10, 2) check (model_cost_usd is null or model_cost_usd >= 0);
