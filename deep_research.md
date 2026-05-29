# Deep Research Mode — Implementation Plan

## Overview

Add a multi-step agentic research loop to Juniper Chat that iteratively searches, reads, and synthesizes web sources into a cited report. Reuses existing `/api/web-search` and `/api/fetch-page` endpoints. Minimal new dependencies.

---

## What Deep Research Mode Is

A **multi-step agentic workflow** where the LLM:
1. **Plans** a research strategy (breaks question into sub-queries)
2. **Searches** the web for each sub-query
3. **Reads** and extracts content from promising results
4. **Synthesizes** findings, identifying gaps
5. **Iterates** — searches again for missing info
6. **Produces** a cited report with inline `[1]`, `[2]` references

ChatGPT, Gemini, and Perplexity all implement this pattern. It takes minutes, not seconds. The UX shows real-time progress with source accumulation.

---

## Current Codebase State

| Component | Status | File |
|-----------|--------|------|
| Web search endpoint | ✅ Exists | `server.js` — `POST /api/web-search` (DDG HTML scraping via cheerio) |
| Page fetch endpoint | ✅ Exists | `server.js` — `POST /api/fetch-page` (cheerio extraction, 12000 char max) |
| Search toggle UI | ✅ Exists | `chat.html` — `#chat-web-search-toggle` checkbox |
| Status display | ✅ Exists | `chat.html` — `setChatWebStatus()` shows search progress |
| Source rendering | ✅ Exists | `chat.html` — `renderChatSources()` renders source chips |
| SSE streaming | ✅ Exists | `chat.html` — full streaming with `appendChatStreamToken()` |
| Abort control | ✅ Exists | `chat.html` — `chatAbortController` for cancellation |
| Single-shot search | ✅ Exists | `chat.html` — `sendMessage()` has `if (webSearchEnabled)` block (linear: search → fetch → inject → LLM) |

**What's missing**: The iterative loop, LLM-driven planning/gap-assessment, source tracking with citation IDs, citation badge rendering, and a mode selector UI.

---

## Architecture

```
User clicks "Deep Research" toggle → sends message
  ↓
Phase 1: PLAN
  LLM call (non‑streaming): "Break this question into 3‑5 search queries"
  → Returns structured JSON array of sub‑queries
  ↓ (streamed progress via setChatWebStatus)
Phase 2: SEARCH LOOP (max 2 iterations)
  For each sub‑query (sequential, 800ms delay between):
    POST /api/web-search (existing endpoint)
    For top 3‑5 results, fetch pages in PARALLEL (Promise.allSettled):
      POST /api/fetch-page (existing endpoint)
    Accumulate in SourceTracker with [N] IDs
  ↓
Phase 3: ASSESS
  LLM call (non‑streaming): "What information is still missing?"
  If gaps found + iterations remain → generate new sub‑queries → back to Phase 2
  ↓
Phase 4: SYNTHESIZE
  LLM call (streaming): writes cited report using accumulated source context
  Instructed to use [1], [2], etc. referencing source IDs
  ↓
Phase 5: RENDER
  Post-process assistant output: regex [(\d+)] → clickable badge elements
  Render source panel below response (extend renderChatSources)
```

---

## Orchestration Approach

### Approach A: Prompt-Based Loop (v1)

Frontend drives the loop. LLM responds with structured JSON for planning and gap assessment. Works with **any model**, no special flags.

Shared `callLlm()` helper handles both streaming and non‑streaming calls, centralizing auth, endpoint, and error handling.

```
callLlm(planSubQueries prompt)            → non‑streaming → JSON
callLlm(per‑sub‑query search/fetch)        → existing endpoints
callLlm(assessCoverage prompt)             → non‑streaming → JSON or "sufficient"
callLlm(synthesizeReport prompt, stream)   → streaming → SSE → cited response
```

**Pros**: Works with any model, simple, no special server flags
**Cons**: More LLM calls, JSON parsing needs robustness layer

### Approach B: Tool-Calling Loop (Future enhancement)

llama.cpp server supports OpenAI-compatible tool calling via `--jinja` flag. The model decides when to call `web_search` or `fetch_url` tools, backend executes them.

**Pros**: More agentic, model controls flow, fewer wasted calls
**Cons**: Requires `--jinja` flag, model must support tool calling, not all users have this enabled

**Decision**: Start with Approach A. Add Approach B as opt-in later.

---

## Implementation Phases

### Phase 0.5 — Shared Helpers + Extraction Upgrade

**Goal**: Extract quality and reliability primitives before building the loop.

**Files to modify**:
- `chat.html` — add `callLlm()`, `extractJson()`, `callLlmStream()` helpers
- `server.js` — upgrade `htmlToReadableText()` to use Readability (optional, recommended)

**Changes**:

1. **Shared `callLlm(messages, {stream, signal})` helper**
   - Wraps POST to `config.baseUrl` with correct auth, `config.modelName`, sampler params
   - `stream: false` → returns response content string
   - `stream: true` → returns reader (same as existing streaming path)
   - Centralizes error handling, lowers code duplication risk

2. **Robust JSON extraction `extractJson(text)`**
   - Try `JSON.parse(text)` directly
   - Strip markdown ```json fences
   - Extract first `[...]` or `{...}` block via regex
   - Fallback: heuristic bracket matching for partial arrays
   - Without this, a single bad LLM response kills the entire research run

3. **Readability extraction (optional, move up from Phase 4)**
   - Add `@mozilla/readability` + `jsdom` to `server.js`
   - Upgrade `htmlToReadableText()` to try Readability first, fall back to cheerio
   - Extraction quality directly bounds research quality — highest‑leverage improvement per dependency cost
   - **Only new dep**: 2 npm packages, only needed if user opts in

### Phase 1 — Core Research Loop

**Goal**: Smallest working deep research mode. No required new dependencies.

**Files to modify**:
- `chat.html` — mode toggle, research loop functions, progress display, rate‑limiting, parallel fetch, abort inter‑step checks, partial output on cancel

**Changes**:

1. **Mode selector UI**
   - Replace single checkbox with segmented control: Normal / Web Search / Deep Research
   - Adds `researchMode` state variable (`"off"`, `"web"`, `"deep"`)
   - Persist choice to `localStorage` (default: `"off"`)
   - Wire into existing `sendMessage()` dispatch

2. **Source tracker class**
   ```js
   class SourceTracker {
     constructor() { this.sources = []; this.urlIndex = new Map(); }
     add(url, title, excerpt) {
       if (this.urlIndex.has(url)) return this.urlIndex.get(url);
       const id = this.sources.length + 1;
       this.sources.push({ id, url, title, excerpt });
       this.urlIndex.set(url, id);
       return id;
     }
     getContext(maxCharsPerSource = 3000) {
       return this.sources.map(s =>
         `[${s.id}] ${s.title}\n${s.excerpt.slice(0, maxCharsPerSource)}`
       ).join('\n\n---\n\n');
     }
     getReferences() {
       return this.sources.map(s => `[${s.id}] ${s.title} — ${s.url}`).join('\n');
     }
   }
   ```

3. **Research loop function**
   - `async function runDeepResearch(query)` called from `sendMessage()`
   - Steps:
     1. `planSubQueries(query)` — non‑streaming LLM call via `callLlm()`, parse with `extractJson()`
     2. Loop (max 2 iterations):
        - `searchAndFetch(subQueries)` — sequential search with **800ms delay** between queries to avoid DDG rate‑limiting; **parallel page fetch** via `Promise.allSettled()`
        - `assessCoverage(query, tracker)` — non‑streaming LLM call, returns new queries or empty array
        - Check `signal.aborted` **after every `await`** — not just inside `fetch()` calls
     3. `synthesizeReport(query, tracker)` — streaming LLM call, produces cited response
   - **Adaptive context budget** (not fixed 45K chars):
     - Start with configurable `maxResearchContext` (default: 8000 chars ≈ safe for 4K‑context models)
     - Scale source excerpts: `charsPerSource = budget / (count + 2)` with ceil/floor
     - If budget exceeded, truncate oldest sources first (preserve recent, likely more relevant)
   - **Partial output on abort**: if search loop completed but synthesis didn't, render accumulated sources + "Research was interrupted" message instead of blank bubble
   - Progress updates via extended `setChatWebStatus()` with phase name and step count

4. **Progress display**
   - Extend `setChatWebStatus()` to accept structured progress:
     ```
     { phase: 'plan' | 'search' | 'extract' | 'assess' | 'synthesize', step, total, message }
     ```
   - Show: "Researching... Step 2/5 — Searching for 'RAG architectures 2026'"
   - Animate source count as they accumulate

5. **Integration in sendMessage()**
   - Add branch: `if (researchMode === 'deep') { await runDeepResearch(userText); return; }`
   - Reuse existing message rendering, abort controller, conversation save logic
   - Pass `msg.sources` to conversation save for reload fidelity

**Verification**:
- Send a deep research query
- Confirm multi-step progress shows in UI
- Confirm response has `[1]`/`[2]` markers (raw text for now)
- Confirm sources tracked, accessible, survive reload
- Confirm abort mid‑research renders partial state, not blank bubble
- Confirm 800ms delay between search queries (check server logs)
- Confirm pages fetched in parallel (check overlapping server timestamps)
- Confirm abort stops research between steps, not just during fetch

### Phase 2 — Citation UI

**Goal**: Transform raw `[N]` markers into interactive citation badges with source panel.

**Files to modify**:
- `chat.html` — citation rendering, source panel, skip‑code‑block regex

**Changes**:

1. **Citation badge rendering**
   - In `finalizeChatStreamMarkdown()` or post-processing step:
     - Regex: replace `[(\d+)]` only **outside code blocks** (parse block structure, skip `<pre>`/`<code>` regions)
     - Replacement: `<a href="#source-N" class="citation-badge" data-id="N">[N]</a>`
   - Style: small pill/badge, subtle background, hover shows source title

2. **Source panel**
   - Extend `renderChatSources()` to render a full panel below the response:
     ```
     ┌─ Sources ─────────────────────────┐
     │ [1] Article Title — example.com   │
     │     "Relevant excerpt..."          │
     │ [2] Paper Title — arxiv.org       │
     │     "Relevant excerpt..."          │
     └───────────────────────────────────┘
     ```
   - Click badge → scroll to source card in panel
   - Click source URL → open in new tab (existing behavior)

3. **CSS for citation badges**
   - Small inline pill style
   - Hover tooltip with source domain
   - Click highlights corresponding source card
   - Matches existing Juniper theme

**Verification**:
- `[1]` in response text renders as clickable badge
- `[1]` inside a code block is NOT converted to badge
- Clicking scrolls to source panel entry
- Source panel shows all tracked sources with titles and URLs

### Phase 3 — Smarter Orchestration

**Goal**: Better research quality through gap assessment and budget tracking.

**Files to modify**:
- `chat.html` — research loop refinement

**Changes**:

1. **Gap assessment**
   - After each search iteration, LLM evaluates collected sources
   - Prompt: "Based on sources about [topics], what's still missing to fully answer [query]?"
   - Returns JSON array of follow-up queries, or empty array if sufficient
   - If empty → skip remaining iterations, proceed to synthesis

2. **Token budget tracking**
   - Approximate: 1 token ≈ 4 chars
   - Track cumulative chars in source tracker
   - When approaching budget (e.g. 80% of estimated context window), switch to synthesis mode
   - Display budget usage in progress UI: "Context: 8K / 20K chars used"

3. **Configurable parameters**
   - Max iterations (default: 2)
   - Max sources per sub‑query (default: 3)
   - Max research context chars (default: 8000)
   - Expose in settings sidebar or as advanced options

**Verification**:
- Research stops early when coverage is sufficient
- Budget tracking prevents context overflow
- Follow-up queries target actual gaps, not redundant searches

### Phase 4 — Polish

**Goal**: Production-quality UX and robustness.

**Files to modify**:
- `chat.html` — UI polish, error handling
- `server.js` — optional: alternative search backends

**Changes**:

1. **Alternative search backends**
   - Add config option for search provider: DDG (default) / SearXNG / Brave / Tavily
   - SearXNG: `GET /search?q=...&format=json` — no API key, self‑hosted
   - Brave: `GET https://api.search.brave.com/res/v1/web/search?q=...` — API key required
   - Tavily: `POST https://api.tavily.com/search` — combines search + extract

2. **Session search cache**
   - Cache search results and extracted text per conversation
   - Avoid re‑fetching same URL across research iterations
   - Clear cache when conversation changes

3. **Error resilience**
   - Graceful handling of: search API failures, page fetch timeouts, LLM JSON parse errors
   - Show partial results even if some steps fail
   - Never block the user from sending a new message if research fails mid-way

---

## Dependency Plan

| Phase | New Dependencies | Rationale |
|-------|-----------------|-----------|
| Phase 0.5 | `@mozilla/readability` + `jsdom` (optional) | Better extraction quality. Only if user opts in. |
| Phase 1-3 | **None** | Reuses existing cheerio + express + DDG scraping |
| Phase 4 | None | Logic-only changes |

**Total new required dependencies: 0**
**Total new optional dependencies: 2** (readability + jsdom)

---

## Search API Options (Reference)

For Phase 4 alternative backends. All use simple `fetch()`, no SDKs.

| Provider | Free Tier | API Key | Quality | Best For |
|----------|-----------|---------|---------|----------|
| **DDG HTML scraping** (current) | Unlimited | No | Medium | Default, zero config |
| **SearXNG** (self-hosted) | Unlimited | No | High (aggregated) | Privacy, no limits |
| **Brave Search** | $5 free credits/mo | Yes | High | Production quality |
| **Tavily** | 1000/mo free | Yes | High (search+extract) | All-in-one |
| **Wikipedia REST API** | 200 req/s | No | High (Wikipedia only) | Factual sub-queries |

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| DDG HTML scraping breaks | Medium | High (search fails) | Accept gracefully; add SearXNG as fallback in Phase 4 |
| Context window overflow | Medium | High (garbled output) | Adaptive budget tracking + oldest-first source truncation in Phase 1 |
| Cloudflare blocks page fetch | High (for some sites) | Low (skip that source) | Accept gracefully, show "couldn't extract" status |
| Model produces bad citation format | Medium | Medium (ugly output) | Post-process regex in Phase 2; `extractJson()` robustness in Phase 0.5 |
| Research takes too long (>3 min) | Medium | Medium (bad UX) | Progress display + cancel button; max iteration caps; parallel page fetch |
| cheerio extraction quality poor | Medium | Medium (weak context) | Optional Readability upgrade in Phase 0.5 |
| Single HTML file becomes unwieldy | Low (Phase 1-3) | Low | Consider extracting JS module if >500 lines added |
| JSON parse fails on LLM output | Medium | High (kills research) | `extractJson()` helper with 3 fallback strategies in Phase 0.5 |

---

## Success Criteria

- [ ] User can toggle "Deep Research" mode (persisted) and send a query
- [ ] Research runs 2+ iterations with visible progress
- [ ] 800ms delay between sequential searches to avoid rate‑limiting
- [ ] Pages fetched in parallel with `Promise.allSettled()`
- [ ] `signal.aborted` checked after every `await`, not just during fetch
- [ ] Abort mid‑research renders partial sources + "interrupted" message
- [ ] Response contains inline `[N]` citations referencing real sources
- [ ] Citations in code blocks are NOT converted to badges
- [ ] Source panel shows all consulted URLs with titles and excerpts
- [ ] Deep research sources survive conversation reload
- [ ] User can cancel research mid-way and see partial output
- [ ] No new required dependencies for Phase 0.5-3
- [ ] Works with any OpenAI-compatible model (no tool-calling requirement)
- [ ] Conversation saves/loads correctly with deep research messages (sources preserved)

---

## Implementation Notes

- **Where to hook**: The `if (webSearchEnabled)` block inside `sendMessage()` (around line 2184 in `chat.html`) is the integration point. Deep research mode wraps this with the iterative loop.
- **Shared `callLlm()`**: Centralize auth, endpoint, model, and sampler params. Two paths: `stream:false` returns string, `stream:true` returns reader for SSE. Eliminates code duplication across plan/assess/synthesize steps.
- **`extractJson()`**: Three‑layer defense. Prevents a single bad LLM output from killing the entire research run.
- **Adaptive budget**: Default 8000 chars. Scales excerpts proportionally. Older sources truncated first when budget tight.
- **Parallel page fetch**: `Promise.allSettled()` on all URLs in a batch. Failures skip gracefully, partial results still usable.
- **Abort support**: Reuse existing `chatAbortController` pattern. Add `if (signal.aborted) throw 'Aborted'` after every `await` in the loop body, not just inside `fetch()` calls.
- **Streaming**: Only the final synthesis step uses SSE streaming. Planning and assessment steps use non‑streaming calls for JSON parsing reliability.
- **Source dedup**: The `SourceTracker` class prevents the same URL from being fetched twice across iterations. Content‑level dedup is not attempted in v1.
- **Model compatibility**: All LLM calls in the loop use the same model and endpoint as regular chat. No special model requirements.
- **Conversation persistence**: `chatMessages.push({role: "assistant", content, sources})` already stores sources on messages. `loadConversation()` must restore them.
