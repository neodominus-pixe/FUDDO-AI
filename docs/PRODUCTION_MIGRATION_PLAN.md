# Plan: bring the hosted Supabase project up to date

Target: the hosted **FUDDO-AI** project (ref `ifedfcgtkikyqawthgqx`, shown as PRODUCTION in the dashboard).
Status: **plan only, nothing has been run.**

## 1. What is wrong now
The hosted database has the old role list (`user`, `admin`) and none of the chef-studio tables
(`dishes`, `messages`, `versions`, `picks`). The code on `main` expects `chef`, `consultant`, `admin` and those tables.

## 2. Step 0: find out exactly which migrations are applied (read-only)
Run in the dashboard SQL editor. Nothing is changed.

```sql
-- applied migrations, if the project was ever pushed with the CLI
select version, name from supabase_migrations.schema_migrations order by version;

-- the facts that matter, whatever way the schema was loaded
select enum_range(null::public.user_role) as roles;
select to_regclass('public.dishes') as dishes, to_regclass('public.versions') as versions,
       to_regclass('public.picks') as picks, to_regclass('public.messages') as messages;
select conname from pg_constraint where conname like 'platings_plate%';   -- shallow-bowl check
select role, count(*) from public.profiles group by role;                 -- who will be renamed
select email, role, created_at from public.profiles where email = 'admin@gmail.com';  -- see section 6
```

Expected: roles `{user,admin}`, the four studio tables missing, so the five `20261206…` files are pending.
If `20261012000000_shallow_bowl.sql` is also missing, it goes first. Files before it are skipped if already applied.

## 3. What each pending file does (all idempotent, so a re-run is harmless)
| Order | File | Effect | Risk |
|---|---|---|---|
| 1 | `20261206000000_chef_consultant_roles` | Renames enum value `user` to `chef`; adds `consultant`. | Existing accounts become `chef` in place (no row rewritten). A renamed value cannot be renamed back without another migration. Must run **on its own**: Postgres will not let a new enum value be used in the transaction that adds it. |
| 2 | `20261206000100_chef_studio` | New tables, helper functions, RLS policies, three storage buckets (`photos`, `images`, `models`), new accounts default to `chef`, `role_invites.role` default becomes `consultant`. | Additive. The default-role change affects only future sign-ups. |
| 3 | `20261206000200_message_versions` | Adds `messages.version_id`. | Additive. |
| 4 | `20261206000300_version_cost` | Adds `versions.model_cost_usd`. | Additive. |
| 5 | `20261206000400_admin_can_use_studio` | Replaces `has_role()` so admins can use the studio. | Function replace only. |

No file drops a table, column or row of data.

## 4. How to apply
**Option A, CLI (preferred; records the migrations so they are not re-run by mistake):**
```
npx supabase login
npx supabase link --project-ref ifedfcgtkikyqawthgqx     # asks for the database password
npx supabase migration list                               # compare local vs remote; confirms step 0
npx supabase db push --dry-run                            # lists exactly what would run
npx supabase db push
```
**Option B, SQL editor:** paste the five files one at a time, in order, each as a separate run
(file 1 must not share a run with file 2).

## 5. Safety net and checks
- **Before:** take a backup (Dashboard > Database > Backups, or a point-in-time restore point if the plan has it).
  The free plan has no PITR, so export first: `npx supabase db dump -f backup.sql` (needs Docker).
- **Do it in a quiet moment.** The dashboard banner announces maintenance on 15 Dec, 16:15 to 17:15. Avoid that window.
- **After:** re-run the step 0 queries: roles should read `{chef,consultant,admin}` and the four tables should exist.
  Then run `npm run test:db` against the **local** stack (already green) and sign in once to the live app as an admin:
  open the studio, open Admin > Accounts and check the Role dropdown lists all three roles.
- **Rollback:** nothing is dropped, so the safe rollback is "restore the backup". Undoing the rename by hand
  would be `alter type public.user_role rename value 'chef' to 'user'`, but the new code would then break, so only
  do that together with rolling the app back.

## 6. Open items
1. **`admin@gmail.com` already exists on production** (created 2026-12-11 21:19). The account made in this session
   exists only on the local Docker database, with a different id. Find out who created the production one. If it is
   not yours, remove its admin role and reset its password.
2. **App environment.** The studio needs its server keys on the host that runs the app (image and 3D-model providers:
   see `.env.example`). Without them it falls back to the built-in sample images and models.
3. **Which app version is live?** If the hosted app is still the older build, migrate and deploy the new build
   together. If it is already the new build, migrate first, since it is broken until then.
4. The README says "six files"; there are now eleven. Worth a one-line fix after the migration.
