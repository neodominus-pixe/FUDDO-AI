# FUDDO-AI: AI brain, provider choice and paid plans

Implementation plan. Written 2026-12-13. Status: **Phase 1 built; its gate waits on the remaining keys**.

This plan contains no code on purpose. Each task says what must be true when it is done; the agent doing the work decides how, following the patterns the project already uses.

How to use it:
- Work phase by phase. Tick a box only when the task is done **and** checked, not when it is written.
- **[Agent]** tasks are for the coding agent. **[You]** tasks only the owner can do (accounts, keys, legal, approvals).
- Every phase ends with a **gate**. Do not start the next phase until the gate is fully ticked.
- Nothing is written to the live (hosted) database without the owner's explicit approval, each time.

---

## 1. Decisions already made

| Topic | Decision |
|---|---|
| The brain | An AI assistant that understands what the chef wants. One thin interface, three providers: Claude, Gemini, ChatGPT. The chef picks one in Settings. |
| Image maker | Chosen separately from the brain (Claude cannot draw images). The chef sees one "AI provider" choice; the image maker follows from it. |
| 3D models | Tripo builds them from the approved image. The AI only supplies the thinking. |
| Blender | **Out of scope for now.** Parked in Phase 5. |
| Dish memory | Each dish is kept as an ingredient list with layers (for a burger: bun, lettuce, tomato, patty, cheese). It is the source of truth. |
| "Remove tomato" | Remove it from the list and edit the previous image ("change only this"); do not redraw from scratch. |
| Who pays | Chef and consultant pay. Admin is free (but still measured). |
| Chef plan | Three tiers, differing by monthly credit allowance. |
| Consultant plan | Flat access to the library, no credits. Three options by billing length: monthly, 6 months, yearly. |
| Credits | Credits per action, not raw AI tokens. Research and chat are cheap, an image costs more, a 3D build costs the most. |
| Payments | Stripe: hosted checkout, customer portal, webhooks. Card details never touch the app. |
| Order | Measure and meter first, bill later. |

### Prices

| Plan | Option | Price | Credits |
|---|---|---|---|
| Chef | Tier 1 | **TBD** | **TBD** |
| Chef | Tier 2 | **TBD** | **TBD** |
| Chef | Tier 3 | **TBD** | **TBD** |
| Consultant | Monthly | **TBD** | none |
| Consultant | 6 months | **TBD** | none |
| Consultant | Yearly | **TBD** | none |
| Admin | n/a | free | unlimited, with a daily safety ceiling |

Prices are set in Phase 4, after real costs are measured. Nothing in the build may hard-code a price.

---

## 2. What exists today (starting point)

- Chat flow: a message is classified as new dish, change or question; an image is made; the chef approves; Tripo builds the 3D model after approval.
- The AI today works with one provider only; without keys it falls back to free sample images and models (the "mock" mode, which must keep working for tests and local work).
- Each version already records the 3D build cost.
- Limits per account already exist (rate limits and a generation quota).
- Roles: chef, consultant, admin. Settings pop-up with Profile and Appearance sections. Account menu with Settings.
- Two databases: local Docker (development) and the hosted Supabase project (live). The live one is missing the newest profile migration.
- There are no provider API keys in the environment yet.

---

## 3. Rules for whoever builds this

- [ ] Read the relevant Next.js guide in `node_modules/next/dist/docs/` before using any Next.js API (this version has breaking changes).
- [ ] Use graphify to find existing code before adding new code; reuse the project's patterns for API routes, guards, error responses, permissions (row-level security) and server-only writes.
- [ ] Smallest complete change. Do not refactor unrelated code.
- [ ] Anything coming from the web or from an AI is untrusted text. The AI gets only low-risk tools, its answers are checked against a strict format, and it can never change accounts, plans or credits.
- [ ] Provider keys stay on the server. Never sent to the browser, never logged.
- [ ] Verify before reporting: typecheck, lint, build, unit, database and end-to-end tests, plus a check in the browser (desktop and phone, light and dark).
- [ ] Look up each provider's and Stripe's **current** documentation before building against them. These change quickly.

---

## Phase 0: Prerequisites

Goal: remove every blocker before the first line of the feature is written.

- [ ] **[You]** Create API keys for the three AI providers and for Tripo, each with a **low spending limit** set in the provider's own dashboard.
- [ ] **[You]** Confirm Tripo's license allows chefs to use generated models commercially (menus, marketing) under your plan.
- [ ] **[You]** Confirm each AI provider's terms allow offering their models to your customers through your keys, and note any rules that must be passed on.
- [x] **[You]** Approve applying the pending profile migration to the live database. **[Agent]** applies it and verifies it. Applied and verified on 2026-12-13.
- [x] **[Agent]** Read the current docs of each provider and write down, per provider: how web search works, how strict-format answers work, how image editing works, how usage and cost are reported. Saved in [PROVIDER_NOTES.md](PROVIDER_NOTES.md) (2026-12-13).
- [x] **[Agent]** Confirm the current baseline is green (all tests pass) before any change. Green on 2026-12-13: typecheck, lint, build, 47 unit, 84 database, 35 end-to-end.
- [ ] **[You]** Start the Stripe account (business details, tax settings). Not needed until Phase 3, but it takes time. Use test mode first.

**Gate:** keys exist with caps, the three provider notes are written, the live database is up to date, the baseline is green.

---

## Phase 1: Brain foundation and metering (no payments)

Goal: the chef can chat with any of the three providers, dishes are kept as ingredient lists, add/remove by text works, and every action is counted in credits. Credits are granted by an admin for now.

### 1A. Provider interface
- [x] One brain interface that the chat feature uses; no provider-specific logic outside the adapters.
- [x] Adapters for Claude, Gemini and ChatGPT, plus the existing mock mode kept for tests and local work.
- [x] The image maker is selected separately and follows the provider choice by default.
- [x] Clear, friendly errors when a provider is down, out of quota or misconfigured. **No silent switching** to another provider; the chef is offered "retry" or "switch".

### 1B. Ingredient list
- [x] A stored ingredient list per dish version, with layer order, so every version knows what is in it.
- ~~The list is shown beside the version as clickable chips.~~ Removed at the owner's request (2026-12-14): the list stays behind the scenes for the AI; changes are typed in the chat.
- [x] Each version carries a short plain-language change note ("Removed tomato").
- [x] The database change is a migration that can be re-run safely, and existing dishes keep working without it.

### 1C. Changing a dish
- [x] "Remove X" and "add X" typed in chat update the list and edit the previous image instead of redrawing. (The free samples hand back the previous picture; the real edit is checked at the gate.)
- ~~Clicking a chip does the same as typing.~~ Removed with the chips.
- [ ] Unclear requests ("make it better") get a short question back rather than a guess.
- [x] The chef's own photo, when given, is used as a reference.

- [x] Any version can be deleted (its files go too, held build credits are released, other versions keep their numbers). Added at the owner's request.

### 1D. Provider choice in Settings
- [x] A new "AI" section in the Settings pop-up where the chef picks the provider.
- [x] The choice is stored per account; a sensible default applies to new accounts.
- [x] Each provider shows a one-line note about where photos and prompts are sent.

### 1E. Recording and metering
- [ ] Each version records which provider and model made it and what it cost. **Partly done:** provider, model and usage (tokens, images) are stored per version; the cost in money is worked out once per-unit prices are confirmed (gate item).
- [x] A credit ledger that only the server can write: grants, spends and refunds, as a never-edited list; the balance is the sum.
- [x] Credits are held before an expensive step and settled with the real cost afterwards; a failed step releases the hold automatically.
- [x] Two requests at once can never spend the same credits.
- [ ] A single configurable table says how many credits each action costs, per model tier (standard or premium). Values are placeholders until Phase 4. **Partly done:** the table exists with placeholder values; there are no premium models yet, so tiers are left for when one is added.
- [x] Admin accounts are never charged, but their usage is recorded and a daily safety ceiling stops runaway spend.
- [x] An admin tool to grant credits to an account, with an audit trail.
- [x] The cost in credits is shown at the approval step ("Build 3D model: N credits") and a clear message appears when credits run out. Shown on the build button; administrators and free samples see no price.
- [x] Changing an account's role updates how it is treated (a chef promoted to admin stops being charged; an admin made a chef needs credits).

### 1F. Safety
- [x] AI answers are checked against a strict format; anything else is rejected.
- [x] Web content and uploaded text are treated as data, never as instructions.
- [x] The AI can take only a small, fixed number of steps per message.
- [x] Existing rate limits and quotas still apply.

### 1G. Test set across providers
- [x] A fixed set of scenarios: new dish, remove an ingredient, add an ingredient, a question, a photo reference, an unclear request.
- [ ] Every provider must pass the same set before it is switchable in Settings. Not enforced in code: run `npm run test:brain` before telling chefs a provider is available.
- [x] The test set runs without real keys through the mock mode in the normal test run, and with real keys as a separate, manually started check.

**Gate:**
- [ ] All three providers pass the scenarios with real (capped) keys.
- [ ] "Remove tomato" gives a believable edit of the previous image, not a new dish.
- [ ] The ledger balance always matches the entries, including after failures.
- [ ] Typecheck, lint, build, unit, database and end-to-end tests are green; browser check done.
- [ ] Real cost per dish measured on about ten dishes and written down (needed for Phase 4).

---

## Phase 2: Research, checking and progress

Goal: smarter, more reliable, and the chef can see what is happening.

- [ ] **Web research:** on a new dish, the AI looks up the dish and uses what it finds in the image description.
- [ ] **Research cache:** results are stored per dish type with an expiry, so the same lookup serves everyone and costs once.
- [ ] **Check step:** a cheap model looks at the result and confirms it matches the ingredient list; at most one automatic retry.
- [ ] **Progress in chat:** the chef sees stages ("Researching", "Drawing", "Checking") instead of waiting silently.
- [ ] **Admin usage view:** cost per dish, per provider and per account.
- [ ] **[You]** Set spending caps at every provider as a hard backstop.
- [ ] An alert when daily spend jumps abnormally.

**Gate:**
- [ ] A new dish shows research-backed results; a repeated dish type reuses the cache.
- [ ] The check step catches a deliberately wrong result and retries once, never more.
- [ ] Progress stages show on desktop and phone.
- [ ] All tests green; browser check done.

---

## Phase 3: Plans and Stripe

**Blocked until the owner has Stripe ready.** Until then this phase stays unstarted, and Phases 1 and 2 stand on their own.

Entry conditions:
- [ ] **[You]** Stripe account active in **test mode** with keys available.
- [ ] **[You]** Business details and tax settings in place.
- [ ] **[You]** Draft terms, privacy and refund pages exist (including who owns generated images and models).

Tasks:
- [ ] Products in Stripe for the three chef tiers and the three consultant options. Prices stay marked TBD until Phase 4; the structure is built first.
- [ ] Hosted checkout for subscribing, and the customer portal for changing or cancelling. The app never handles card details.
- [ ] Webhook handling: credits are granted when a payment succeeds; every event is applied only once even if delivered twice; failed payments get a short grace period; cancellation moves the account to read-only.
- [ ] One place that answers "what is this account allowed to do?" from its plan; both the screens and the server use it.
- [ ] Consultant access to the library depends on an active consultant plan. Chef generation depends on credits.
- [ ] Monthly credit allowance resets and does not roll over; top-up packs last longer. (Check local rules on expiring prepaid credit.)
- [ ] A "Plan and usage" section in Settings: plan, balance, history by dish, upgrade and top-up buttons, and a warning when credits run low.
- [ ] A lapsed or cancelled plan is **read-only, never deleted**: the person can still view and download their dishes.
- [ ] A path for consultants to subscribe (for example an invite that ends at checkout), since roles are assigned by admins or invites today.
- [ ] Launch codes and coupons.
- [ ] Role changes and billing stay consistent (promotion, demotion, subscription already active).

**Gate:**
- [ ] The full flow works in Stripe **test mode**: subscribe, receive credits, spend, run out, top up, fail a payment, cancel, resubscribe.
- [ ] Duplicate webhooks change nothing.
- [ ] A lapsed account keeps all its data.
- [ ] All tests green; browser check done.

---

## Phase 4: Launch readiness

- [ ] **[You]** Replace every TBD with a real price, using the measured costs from Phase 1, plus payment fees and tax.
- [ ] **[Agent]** Set the credit costs per action from the measured numbers.
- [ ] **[You]** Terms, privacy, refunds and the ownership statement are published and linked.
- [ ] **[You]** Tax registration done where it applies.
- [ ] **[Agent]** Apply all migrations to the live database (with the owner's approval) and verify them.
- [ ] **[You]** Switch Stripe from test mode to live mode.
- [ ] **[Agent]** Final regression: every role (chef, consultant, admin), every plan, desktop and phone, light and dark.
- [ ] Rollback plan written: how to turn billing off and fall back to admin-granted credits.
- [ ] Monitoring: spend alerts and failed-webhook alerts reach the owner.

**Gate:** one real subscription (a small purchase by the owner) works end to end and can be refunded.

---

## Phase 5: Later (parked, do not build now)

- [ ] Bring-your-own-key for power users (credits not consumed).
- [ ] Kitchen or team accounts: several chefs under one subscription.
- [ ] Allergen flags from the ingredient list.
- [ ] Revisit Blender for post-processing (scale, position, file size, preview renders), only if a real need appears.

---

## Risk list

| Risk | Mitigation |
|---|---|
| Undercharging; Tripo's cost varies per build | Measure first; credits decouple price from provider cost; adjust credit costs without changing plans |
| Three providers behave differently | Same scenarios for all; a provider is switchable only after passing |
| A prompt hidden in web content takes over the AI | Untrusted content rules; few safe tools; strict answer format; step cap |
| Runaway spend from a bug or abuse | Daily admin ceiling, provider caps, alerts, existing rate limits |
| Free-trial abuse | Email verification plus existing limits |
| Two requests spend the same credits | One database step for check and spend |
| Duplicate Stripe events | Each event applied once |
| Chargebacks and refunds | Clear refund policy; refunds recorded in the ledger |
| Provider price or feature changes | Thin interface; re-read docs before each provider task |

---

## Progress tracker

- [ ] Phase 0: Prerequisites
- [ ] Phase 1: Brain foundation and metering
- [ ] Phase 2: Research, checking and progress
- [ ] Phase 3: Plans and Stripe (waits for Stripe)
- [ ] Phase 4: Launch readiness
- [ ] Phase 5: Later (parked)
