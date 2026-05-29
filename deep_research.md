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
  LLM call: "Break this question into 3-5 search queries"
  → Returns structured JSON array of sub-queries
  ↓ (streamed progress via setChatWebStatus)
Phase 2: SEARCH LOOP (max 3 iterations)
  For each sub-query:
    POST /api/web-search (existing endpoint)
    For top 3-5 results:
      POST /api/fetch-page (existing endpoint)
      Accumulate in SourceTracker with [N] IDs
  ↓
Phase 3: ASSESS
  LLM evaluates: "What information is still missing?"
  If gaps found + iterations remain → generate new sub-queries → back to Phase 2
  ↓
Phase 4: SYNTHESIZE
  LLM writes cited report using accumulated source context
  Instructed to use [1], [2], etc. referencing source IDs
  ↓
Phase 5: RENDER
  Post-process assistant output: regex [(N)] → clickable badge elements
  Render source panel below response (extend renderChatSources)
```

---

## Orchestration Approaches

### Approach A: Prompt-Based Loop (Recommended for v1)

Frontend drives the loop. LLM responds with structured JSON for planning and gap assessment. Works with **any model**, no special flags.

```
Frontend: sendMessage() → calls planSubQueries()
Frontend: for each sub-query → calls searchAndFetch()
Frontend: calls assessCoverage() → LLM returns gap queries or "sufficient"
Frontend: loops back or proceeds to synthesize()
Frontend: calls streamCitedResponse() → normal SSE streaming
```

**Pros**: Works with any model, simple, no special server flags
**Cons**: More LLM calls, JSON parsing can be fragile

### Approach B: Tool-Calling Loop (Future enhancement)

llama.cpp server supports OpenAI-compatible tool calling via `--jinja` flag. The model decides when to call `web_search` or `fetch_url` tools, backend executes them.

**Pros**: More agentic, model controls flow, fewer wasted calls
**Cons**: Requires `--jinja` flag, model must support tool calling, not all users have this enabled

**Decision**: Start with Approach A. Add Approach B as opt-in later.

---

## Implementation Phases

### Phase 1 — Core Research Loop

**Goal**: Smallest working deep research mode. No new dependencies.

**Files to modify**:
- `chat.html` — add mode toggle, research loop functions, progress display

**Changes**:

1. **Mode selector UI**
   - Add radio buttons or segmented control near `#chat-web-search-toggle`
   - Options: Normal / Web Search / Deep Research
   - When "Deep Research" selected, sets a `researchMode` variable to `"deep"`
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
   - New `async function runDeepResearch(query)` called from `sendMessage()`
   - Steps:
     1. `planSubQueries(query)` — non-streaming LLM call, parse JSON array
     2. Loop (max 2 iterations):
        - `searchAndFetch(subQueries)` — call existing endpoints, accumulate in tracker
        - `assessCoverage(query, tracker)` — non-streaming LLM call, returns new queries or empty
     3. `synthesizeReport(query, tracker)` — streaming LLM call, produces cited response
   - Budget controls:
     - Max 3 sources per sub-query (9-15 total across iterations)
     - Max 3000 chars per source excerpt
     - Max total context ~45,000 chars (~11K tokens)
   - Progress updates via `setChatWebStatus()` with phase name, step count, current action

4. **Progress display extensions**
   - Extend `setChatWebStatus()` to accept structured progress objects:
     ```
     { phase: 'plan' | 'search' | 'extract' | 'assess' | 'synthesize', step, total, message }
     ```
   - Show: "Researching... Step 2/5 — Searching for 'RAG architectures 2026'"
   - Animate source count as they accumulate

5. **Integration in sendMessage()**
   - Add branch: `if (researchMode === 'deep') { await runDeepResearch(userText); return; }`
   - Reuse existing message rendering, abort controller, conversation save logic

**Verification**:
- Send a deep research query
- Confirm multi-step progress shows in UI
- Confirm response has `[1]`/`[2]` markers (raw text for now)
- Confirm sources are tracked and accessible
- Confirm abort works mid-research

---

### Phase 2 — Citation UI

**Goal**: Transform raw `[N]` markers into interactive citation badges with source panel.

**Files to modify**:
- `chat.html` — citation rendering, source panel

**Changes**:

1. **Citation badge rendering**
   - In `finalizeChatStreamMarkdown()` or post-processing step:
     - Regex: `/\[(\d+)\]/g` → replace with `<a href="#source-N" class="citation-badge" data-id="N">[N]</a>`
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
- Clicking scrolls to source panel entry
- Source panel shows all tracked sources with titles and URLs

---

### Phase 3 — Smarter Orchestration

**Goal**: Better research quality through gap assessment, summarization, and budget tracking.

**Files to modify**:
- `chat.html` — research loop refinement

**Changes**:

1. **Gap assessment**
   - After each search iteration, LLM evaluates collected sources
   - Prompt: "Based on sources about [topics], what's still missing to fully answer [query]?"
   - Returns JSON array of follow-up queries, or empty array if sufficient
   - If empty → skip remaining iterations, proceed to synthesis

2. **Progressive summarization**
   - If total extracted text exceeds budget, summarize older sources:
     - LLM call per source: "Extract 5 key facts relevant to [query]"
     - Replace full text with summarized facts in context
     - Preserve source IDs for citation continuity

3. **Token budget tracking**
   - Approximate: 1 token ≈ 4 chars
   - Track cumulative chars in source tracker
   - When approaching budget (e.g. 80% of estimated context window), switch to synthesis mode
   - Display budget usage in progress UI: "Context: 45K / 60K tokens used"

4. **Configurable parameters**
   - Max iterations (default: 2)
   - Max sources per sub-query (default: 3)
   - Max chars per source (default: 3000)
   - Expose in settings sidebar or as advanced options

**Verification**:
- Research stops early when coverage is sufficient
- Budget tracking prevents context overflow
- Follow-up queries target actual gaps, not redundant searches

---

### Phase 4 — Polish

**Goal**: Production-quality UX and robustness.

**Files to modify**:
- `chat.html` — UI polish, error handling
- `server.js` — optional: alternative search backends, better extraction

**Changes**:

1. **Collapsible intermediate steps**
   - Show research steps as collapsible sections within the assistant message
   - Pattern: `<details><summary>Step 1: Searched for "..."</summary>...results...</details>`
   - Final synthesis always visible (not collapsed)

2. **Alternative search backends**
   - Add config option for search provider: DDG (default) / SearXNG / Brave / Tavily
   - SearXNG: `GET /search?q=...&format=json` — no API key, self-hosted
   - Brave: `GET https://api.search.brave.com/res/v1/web/search?q=...` — API key required
   - Tavily: `POST https://api.tavily.com/search` — combines search + extract

3. **Better content extraction (optional dependency)**
   - Add `@mozilla/readability` + `jsdom` to `server.js`
   - Upgrade `htmlToReadableText()` to use Readability when available
   - Fall back to cheerio if Readability fails
   - This is the only new dependency: 2 npm packages

4. **Source credibility hints**
   - Extract domain from URL
   - Show domain icon or label (government, academic, news, blog, etc.)
   - Basic heuristic: `.gov`, `.edu` → higher credibility indicator

5. **Session search cache**
   - Cache search results and extracted text per conversation
   - Avoid re-fetching same URL across research iterations
   - Clear cache when conversation changes

6. **Error resilience**
   - Graceful handling of: search API failures, page fetch timeouts, LLM JSON parse errors
   - Show partial results even if some steps fail
   - Never block the user from sending a new message if research fails mid-way

---

## Dependency Plan

| Phase | New Dependencies | Rationale |
|-------|-----------------|-----------|
| Phase 1 | **None** | Reuses existing cheerio + express + DDG scraping |
| Phase 2 | None | Pure frontend CSS + JS |
| Phase 3 | None | Logic-only changes |
| Phase 4 | `@mozilla/readability` + `jsdom` (optional) | Better extraction quality. Only if user opts in. SearXNG is self-hosted, no SDK needed. |

**Total new required dependencies: 0**
**Total new optional dependencies: 2** (readability + jsdom for Phase 4)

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
| Context window overflow | Medium | High (garbled output) | Budget tracking + source truncation in Phase 3 |
| Cloudflare blocks page fetch | High (for some sites) | Low (skip that source) | Accept gracefully, show "couldn't extract" status |
| Model produces bad citation format | Medium | Medium (ugly output) | Post-process regex in Phase 2; prompt engineering |
| Research takes too long (>3 min) | Medium | Medium (bad UX) | Progress display + cancel button; max iteration caps |
| cheerio extraction quality poor | Medium | Medium (weak context) | Upgrade to Readability in Phase 4 |
| Single HTML file becomes unwieldy | Low (Phase 1-3) | Low | Consider extracting JS module if >500 lines added |

---

## Success Criteria

- [ ] User can toggle "Deep Research" mode and send a query
- [ ] Research runs 2+ iterations with visible progress
- [ ] Response contains inline `[N]` citations referencing real sources
- [ ] Source panel shows all consulted URLs with titles and excerpts
- [ ] User can cancel research mid-way
- [ ] No new required dependencies for Phase 1-3
- [ ] Works with any OpenAI-compatible model (no tool-calling requirement)
- [ ] Conversation saves/loads correctly with deep research messages

---

## Implementation Notes

- **Where to hook**: The `if (webSearchEnabled)` block inside `sendMessage()` (around line 2062 in `chat.html`) is the integration point. Deep research mode wraps this with the iterative loop.
- **Abort support**: Reuse existing `chatAbortController` pattern. Each sub-call (search, fetch, LLM) checks `signal.aborted` before proceeding.
- **Streaming**: Only the final synthesis step uses SSE streaming. Planning and assessment steps use non-streaming LLM calls for JSON parsing reliability.
- **Source dedup**: The `SourceTracker` class prevents the same URL from being fetched twice across iterations.
- **Model compatibility**: All LLM calls in the loop use the same model and endpoint as regular chat. No special model requirements.
