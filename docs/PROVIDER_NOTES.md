# AI provider notes (Phase 0)

Checked 2026-12-13 against each provider's current documentation. These APIs change often: re-read the source page before building each adapter, and treat anything marked **unverified** as a question, not a fact.

Part of [AI_BRAIN_AND_BILLING_PLAN.md](AI_BRAIN_AND_BILLING_PLAN.md).

## Summary

| | Claude (Anthropic) | ChatGPT (OpenAI) | Gemini (Google) |
|---|---|---|---|
| Suggested brain model | `claude-sonnet-5-5` | `gpt-6.3-astra` | a `gemini-4-*` model, picked by the test set |
| Suggested check-step model | `claude-haiku-5-5` | **unverified**: pick a small model during Phase 1 | **unverified**: pick a small model during Phase 1 |
| Web search | built-in server tool | built-in tool | built-in tool |
| Strict-format answers | yes | yes (already used in this project) | yes; together with search it is **Preview** |
| Reads images (chef's photo, check step) | yes | yes | yes |
| Draws or edits images | **no** | yes | yes |
| Cost reporting | token counts in each response | token counts; search billed per call | **unverified** |

Because Claude cannot draw, a chef who picks Claude still gets images from OpenAI or Gemini. The plan already separates the brain from the image maker.

---

## Claude (Anthropic)

Source: the bundled Claude API reference (model table cached 2026-11-03) and platform.claude.com.

- **How to call it:** the official SDK, `@anthropic-ai/sdk`, through the Messages API. Do not hand-roll requests or use an OpenAI-compatible shim.
- **Models and prices** (per million tokens, input / output):

  | Model | Id | Price | Role here |
  |---|---|---|---|
  | Claude Sonnet 5.5 | `claude-sonnet-5-5` | $2 / $10 | the brain |
  | Claude Haiku 5.5 | `claude-haiku-5-5` | $0.10 / $0.50 (prompts up to 100K tokens) | the check step |
  | Claude Opus 5.5 | `claude-opus-5-5` | $4 / $20 | only if the test set shows Sonnet falling short |

  Use the ids exactly as written; never add a date suffix.
- **Web search:** server tool type `web_search_20260318`, name `web_search`. Options include `max_uses` and allowed or blocked domains. Search errors come back inside a normal response, not as a raised error, so the adapter must check for them. Search is billed on top of tokens; **the per-search price is unverified**.
- **Strict-format answers:** `output_config.format` with a JSON schema, or tools with `strict: true`. Forcing a specific tool (`tool_choice` "any" or "tool") returns an error on Sonnet 5.5 and Opus 5.5: use "auto" plus strict tools or the response format instead.
- **Thinking and effort:** thinking cannot simply be switched off on Sonnet 5.5 or Opus 5.5; depth is set with `output_config.effort`. Start chat routes at `low`. Sonnet 5.5's default is `high`, Haiku 5.5's is `medium`; set it explicitly.
- **Images in:** base64 or URL image blocks, so the chef's photo and the check step both work.
- **Refusals:** a response can end with `stop_reason` "refusal"; check it before reading content. Sonnet 5.5 supports a server-side fallback setting for this case.
- **Prefill:** sending a partial assistant answer to steer the format returns an error. Use the strict format instead.
- **Cost reporting:** `usage` in every response (input, output and cache tokens).
- **Cache:** a stable system prompt and tool list can be cached, which matters for a chat brain that resends the same instructions every turn.

---

## ChatGPT (OpenAI)

Sources: developers.openai.com/api/docs/guides/tools-web-search and /guides/image-generation (the old platform.openai.com links now redirect there).

- **What exists in this project already:** `lib/chef/ai.ts` calls the Responses API with Structured Outputs for the decision, and the Image API for drawing and editing (`images/generations`, `images/edits`). The adapter mostly wraps that.
- **Brain model:** the docs recommend `gpt-6.3-astra` for new integrations; reasoning effort `high` or `xhigh` for multi-step research.
- **Web search:** tool type `web_search` in the Responses API (`web_search_preview` is the older form). Results include `url_citation` annotations and a `sources` list. **The docs require citations to be shown as clickable links when web results are displayed to the user.** For FUDDO the research feeds the image description rather than being shown, but if any researched text is shown in chat, links must go with it. Search is billed per tool call on top of tokens; see the pricing page.
- **Strict-format answers:** already in use (Structured Outputs). The web search page does not say how the two combine; **test that in Phase 2**.
- **Images:** `gpt-image-2.6-flare` (the model this project uses) and `gpt-image-2.6-sunburst`, which the docs call the choice when "editing precision matters most". That makes Sunburst the candidate for "remove tomato" edits; the test set decides.
- **Editing only one part:** `POST /v1/images/edits` takes the previous image plus the instruction. A `markup` input (a transparent PNG the size of the image) or a mask can point at the area to change. The docs say masks are followed loosely, so the prompt still has to say "change only this".
- **Cost reporting:** token usage per response; image cost per the pricing page. **Exact per-image prices unverified.**

---

## Gemini (Google)

Sources: aistudio.google.com/docs/google-search, /docs/image-generation and /docs/structured-output (the old ai.google.dev links now redirect there).

- **New API surface:** the current docs use the **Interactions API** (`client.interactions.create`), not the older Generate Content API. The adapter should follow the current docs.
- **Brain models:** the Gemini 4 family (`gemini-4-carbon`, `gemini-4-argon`, `gemini-4-neon`, `gemini-4-hydrogen`) and `gemini-3.8-flash`. The docs do not rank them; the test set picks one.
- **Web search:** tool `{"type": "google_search"}`. Citations come back as `url_citation` annotations. Pricing on Gemini 3 and newer: the first 5,000 search requests a month are free, then **$14 per 1,000**, counted per query the model runs (even uncited ones). Default limit: 1,500 searches a day per project on the paid tier.
- **Strict-format answers:** `response_format` with `type: "text"`, `mime_type: "application/json"` and a `schema`. Combining it with `google_search` in one request is supported on Gemini 4 and 3 models but marked **Preview**: plan a fallback of researching first, then asking for the strict answer in a second call.
- **Images:** `gemini-nano-banana-3` (newest), `gemini-3.1-flash-lite-image` (fastest, cheapest), `gemini-3-pro-image` (premium). This project's texture feature still uses `gemini-2.5-flash-image`, which the docs now call legacy.
- **Editing:** send the previous image and the instruction together; the docs' own prompts add lines like "Do not change any other elements of the image." Multi-turn edits can continue from the previous result.
- **Cost reporting:** **unverified**. The image page lists token counts per output size but no per-image price in the part read; the response's usage fields were not confirmed.

---

## Tripo (3D models)

Already integrated and checked against Tripo's API v3 docs on 2026-12-06 (see `lib/chef/tripo.ts`): image-to-model, task polling, the cost of each build reported in USD, and outputs deleted after 7 days (the project downloads them immediately). The commercial-use license question is an owner task in Phase 0.

---

## Open questions for Phase 1 and 2

- Per-search prices for Claude and OpenAI, and per-image prices for OpenAI and Gemini: take them from the pricing pages when measuring real cost.
- Whether OpenAI's strict format works together with web search in one call.
- Gemini's usage and cost fields in responses.
- Which small OpenAI and Gemini models to use for the check step.
- Which Gemini 4 model the test set prefers.

## Sources

- Claude API reference bundled with Claude Code (model table cached 2026-11-03); live docs at platform.claude.com
- https://developers.openai.com/api/docs/guides/tools-web-search
- https://developers.openai.com/api/docs/guides/image-generation
- https://aistudio.google.com/docs/google-search
- https://aistudio.google.com/docs/image-generation
- https://aistudio.google.com/docs/structured-output
