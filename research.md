# Research: Deep Research Mode for AI Chat Applications (2026)

## Summary

"Deep research" is an agentic multi-step search → read → synthesize loop where an LLM autonomously plans, searches, reads, and iterates to produce cited reports. ChatGPT, Gemini, and Perplexity all implement variants: async background execution, streaming progress, and collaborative plan refinement. Minimal-dependency implementations need only a search API (SearXNG/Brave/Tavily), a content extractor (Readability.js + jsdom or cheerio), and an LLM orchestration loop — no Playwright, no Express, no heavy frameworks.

---

## 1. What Is Deep Research Mode?

Deep research is a **multi-step agentic workflow** where the LLM:
1. **Plans** a research strategy (breaks question into sub-queries)
2. **Searches** the web for each sub-query
3. **Reads** and extracts content from promising results
4. **Synthesizes** findings, identifying gaps
5. **Iterates** — searches again for missing info
6. **Produces** a cited report

### How Major Platforms Implement It

#### ChatGPT Deep Research (Feb 2025)
- Powered by o3 model optimized for web browsing + data analysis
- Trained via end-to-end reinforcement learning on browsing/reasoning tasks
- Takes 5–30 minutes per query; runs asynchronously
- Shows a sidebar with steps taken and sources used in real-time
- Outputs a fully cited report with embedded analysis
- Free tier: 5 queries/month; Plus: 25; Pro: 250
- Lightweight version uses o4-mini for cost efficiency
- [Source: OpenAI Blog — Introducing Deep Research](https://openai.com/index/introducing-deep-research/)

#### Gemini Deep Research Agent (Apr 2026)
- API-accessible via `deep-research-preview-04-2026` agent ID
- Runs as **background task** — must set `background=true`
- Supports **collaborative planning**: returns a plan first, user refines, then executes
- Built-in tools: Google Search, URL Context (page reading), Code Execution, MCP servers, File Search
- Streaming with `thinking_summaries: "auto"` shows intermediate reasoning
- Two tiers: Deep Research (~$1-3/task, ~80 searches) and Deep Research Max (~$3-7/task, ~160 searches)
- Max research time: 60 minutes; most tasks complete in ~20 min
- Uses Interactions API: `POST /v1beta/interactions` → poll or stream
- [Source: Gemini Deep Research Agent Docs](https://ai.google.dev/gemini-api/docs/deep-research)

#### Perplexity Deep Research
- Iterative search-synthesize loop with source citations
- Shows progress indicators and source accumulation
- UX: user types query → sees live search progress → receives synthesized answer with inline citations
- [Source: Perplexity.ai](https://perplexity.ai/)

### Common UX Pattern
```
User query → [Plan phase] → [Search phase with progress stream] → [Synthesis phase] → Cited report
                         ↓                                    ↑
                         └─── User can refine/interrupt ──────┘
```

Key UX elements:
- **Progress sidebar** showing steps taken, sources found
- **Streaming** — partial results appear as research progresses
- **Citations** — inline numbered references to sources
- **Interruptible** — user can refine mid-research
- **Asynchronous** — takes minutes, not seconds

---

## 2. Core Technical Components

### 2.1 Search Layer
Convert a query into a list of candidate URLs with titles and snippets.

### 2.2 Content Extraction Layer
Fetch each URL and extract readable article text (strip nav, ads, scripts).

### 2.3 Orchestration Loop
LLM-driven loop:
```
plan → search → extract → assess gaps → search again → synthesize → cite
```

### 2.4 Citation Tracker
Maintain a source index mapping `[1]`, `[2]`, etc. to URL + title + relevant excerpt.

### 2.5 Token Budget Manager
Control total extracted text to stay within context window limits.

### 2.6 Streaming/Progress Reporter
SSE or WebSocket to push progress updates to the client UI.

---

## 3. Search API Options (Minimal Dependencies)

### 3.1 SearXNG (Self-Hosted, Free) — ★ RECOMMENDED
- **Self-hosted** meta-search engine aggregating Google, Bing, DuckDuckGo, etc.
- No API key needed. No rate limits (your instance).
- JSON endpoint: `GET /search?q={query}&format=json`
- Returns: title, url, content (snippet), engine, score
- Deploy via Docker: `docker run -p 8080:8080 searxng/searxng`
- Enable JSON format in `settings.yml` under `search: formats: [json]`
- **Cost:** Free (self-hosted)
- **Dependency:** None (just `fetch`)
```javascript
// Minimal SearXNG client — no SDK needed
async function searxngSearch(query, baseUrl = 'http://localhost:8080') {
  const url = `${baseUrl}/search?q=${encodeURIComponent(query)}&format=json`;
  const res = await fetch(url);
  const data = await res.json();
  return data.results.map(r => ({
    title: r.title,
    url: r.url,
    snippet: r.content,
    engine: r.engine
  }));
}
```
- [Source: SearXNG Search API Docs](https://docs.searxng.org/dev/search_api.html)

### 3.2 Brave Search API (Free Tier Available)
- **$5 free credits/month** (auto-applied)
- Endpoint: `GET https://api.search.brave.com/res/v1/web/search?q={query}`
- Auth: `X-Subscription-Token` header
- Returns JSON with web results, titles, URLs, descriptions
- 50 queries/second on free plan
- **Cost:** Free tier ($5/mo credits) → $0.003/query after
- **Dependency:** None (just `fetch`)
```javascript
async function braveSearch(query, apiKey) {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=10`;
  const res = await fetch(url, {
    headers: { 'X-Subscription-Token': apiKey, 'Accept': 'application/json' }
  });
  const data = await res.json();
  return data.web?.results?.map(r => ({
    title: r.title,
    url: r.url,
    snippet: r.description
  })) || [];
}
```
- [Source: Brave Search API](https://brave.com/search/api/)

### 3.3 Tavily API (Free Tier, Search + Extract Combined)
- Endpoint: `POST https://api.tavily.com/search`
- Returns search results **with optional full content extraction** (`include_raw_content: true`)
- Also has `/extract` endpoint for scraping URLs
- **Cost:** Free tier available (1,000 credits/mo on free plan)
- **Dependency:** None (just `fetch`), SDK optional
```javascript
async function tavilySearch(query, apiKey) {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: 'advanced',
      include_answer: true,
      max_results: 5
    })
  });
  const data = await res.json();
  return { answer: data.answer, results: data.results };
}
```
- [Source: Tavily API Docs](https://docs.tavily.com/documentation/api-reference/endpoint/search)

### 3.4 DuckDuckGo Instant Answer API (Free, No Key, Limited)
- Endpoint: `GET https://api.duckduckgo.com/?q={query}&format=json&no_redirect=1`
- **Limitation:** Returns instant answers (abstract, related topics) — NOT full web search results
- No API key required
- Useful for definitions, Wikipedia-style summaries, disambiguation
- Not sufficient alone for deep research — needs supplement
- [Source: DuckDuckGo API](https://api.duckduckgo.com/)

### 3.5 Google Programmable Search Engine (Free 100/day, Being Discontinued)
- Endpoint: `GET https://www.googleapis.com/customsearch/v1?key={KEY}&cx={CX}&q={query}`
- **100 free queries/day**, then $5/1000 queries
- ⚠️ **Being discontinued Jan 1, 2027** — not recommended for new projects
- [Source: Google Custom Search JSON API](https://developers.google.com/custom-search/v1/overview)

### 3.6 Wikipedia REST API (Free, No Key, Specific Use)
- Summary: `GET https://en.wikipedia.org/api/rest_v1/page/summary/{title}`
- Full HTML: `GET https://en.wikipedia.org/api/rest_v1/page/html/{title}`
- Rate limit: 200 req/s, set unique User-Agent
- Great for factual/encyclopedic sub-queries
- [Source: Wikipedia REST API](https://en.wikipedia.org/api/rest_v1/)

### Search API Comparison Table

| Provider | Free Tier | API Key | Full Web Results | Best For |
|----------|-----------|---------|------------------|----------|
| **SearXNG** | Unlimited (self-hosted) | No | ✅ Yes (aggregated) | **Primary choice** — free, no limits, no keys |
| **Brave** | $5/mo free credits | Yes | ✅ Yes | Backup/production — high quality index |
| **Tavily** | 1,000/mo free | Yes | ✅ Yes (with content) | All-in-one search + extract |
| **DuckDuckGo** | Unlimited | No | ❌ Instant answers only | Supplement for definitions |
| **Wikipedia** | 200 req/s | No | ✅ Wikipedia only | Factual sub-queries |
| **Google CSE** | 100/day | Yes | ✅ Yes | ⚠️ Discontinued Jan 2027 |

---

## 4. Content Extraction Without Playwright/Puppeteer

### 4.1 @mozilla/readability + jsdom — ★ RECOMMENDED
- Firefox Reader View's extraction engine
- Requires a DOM — use `jsdom` (lighter than Puppeteer)
- **Total deps:** `@mozilla/readability` (0 deps) + `jsdom` (~2MB)
- Returns: title, content (HTML), textContent, excerpt, byline
```javascript
const { JSDOM } = require('jsdom');
const { Readability } = require('@mozilla/readability');

async function extractArticle(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ResearchBot/1.0)' }
  });
  const html = await res.text();
  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();
  return {
    title: article.title,
    text: article.textContent,
    excerpt: article.excerpt,
    length: article.length
  };
}
```
- [Source: mozilla/readability GitHub](https://github.com/mozilla/readability)

### 4.2 cheerio (HTML Parsing Only)
- ~1MB, jQuery-like API for HTML
- No built-in article detection — you write extraction rules
- Good when you need structured data (tables, lists) not just article text
```javascript
const cheerio = require('cheerio');

async function extractWithCheerio(url) {
  const res = await fetch(url);
  const html = await res.text();
  const $ = cheerio.load(html);
  
  // Strip scripts, styles, nav, footer
  $('script, style, nav, footer, header, aside, .ad, .sidebar').remove();
  
  // Get main content
  const mainContent = $('main, article, [role="main"], .post-content, .entry-content').first();
  const text = (mainContent.length ? mainContent : $('body')).text();
  
  // Clean up whitespace
  return text.replace(/\s+/g, ' ').trim().slice(0, 10000);
}
```

### 4.3 Pure fetch + Regex (Zero Dependencies)
- Works for simple pages, breaks on JS-heavy sites
- Zero dependencies beyond native `fetch`
```javascript
async function extractPlainText(url) {
  const res = await fetch(url);
  const html = await res.text();
  // Remove tags
  let text = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<style[\s\S]*?<\/style>/gi, '');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.replace(/&[a-z]+;/gi, ' ');
  return text.replace(/\s+/g, ' ').trim().slice(0, 8000);
}
```

### Content Extraction Comparison

| Method | Deps | Quality | Handles JS Sites | Size |
|--------|------|---------|-----------------|------|
| **Readability + jsdom** | 2 | ★★★★★ Best | ❌ No | ~2MB |
| **cheerio** | 1 | ★★★☆ Good (custom rules) | ❌ No | ~1MB |
| **fetch + regex** | 0 | ★★☆☆ Basic | ❌ No | 0 |
| Playwright | 1 | ★★★★★ | ✅ Yes | ~200MB |

**Recommendation:** Use `@mozilla/readability` + `jsdom` as primary. Fall back to `cheerio` for structured data. Both run in Node.js without a browser.

---

## 5. Multi-Step Research Loop Architecture

### 5.1 Core Loop Pattern

```
┌─────────────────────────────────────────────────┐
│                  USER QUERY                       │
└─────────────────┬───────────────────────────────┘
                  ▼
         ┌────────────────┐
         │  1. PLAN       │  LLM breaks query into 3-5 sub-questions
         └───────┬────────┘
                 ▼
         ┌────────────────┐
         │  2. SEARCH     │  Search each sub-question via API
         └───────┬────────┘
                 ▼
         ┌────────────────┐
         │  3. EXTRACT    │  Fetch top 3-5 URLs per sub-question, extract text
         └───────┬────────┘
                 ▼
         ┌────────────────┐
         │  4. ASSESS     │  LLM evaluates: gaps? contradictions? need more?
         └───────┬────────┘
                 ▼
            ┌──────────┐
            │ Gaps?    │──Yes──→ back to SEARCH (max 3 iterations)
            └────┬─────┘
                 │ No
                 ▼
         ┌────────────────┐
         │  5. SYNTHESIZE │  LLM writes cited report from collected sources
         └───────┬────────┘
                 ▼
         ┌────────────────┐
         │  6. CITE       │  Map inline [1], [2] to source URLs
         └────────────────┘
```

### 5.2 Implementation Skeleton (Node.js, No Framework)

```javascript
// deep-research.js — minimal implementation

const { JSDOM } = require('jsdom');
const { Readability } = require('@mozilla/readability');

// ─── Config ───
const MAX_ITERATIONS = 3;
const MAX_SOURCES_PER_QUERY = 5;
const MAX_CHARS_PER_SOURCE = 4000;
const MAX_TOTAL_CHARS = 60000; // token budget guard

// ─── Search (SearXNG) ───
async function search(query, searxngUrl = 'http://localhost:8080') {
  const url = `${searxngUrl}/search?q=${encodeURIComponent(query)}&format=json`;
  const res = await fetch(url);
  const data = await res.json();
  return (data.results || []).slice(0, 10).map(r => ({
    title: r.title, url: r.url, snippet: r.content
  }));
}

// ─── Extract ───
async function extractText(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'ResearchBot/1.0' },
      signal: AbortSignal.timeout(10000) // 10s timeout
    });
    const html = await res.text();
    const dom = new JSDOM(html, { url });
    const article = new Readability(dom.window.document).parse();
    return article?.textContent?.slice(0, MAX_CHARS_PER_SOURCE) || '';
  } catch { return ''; }
}

// ─── LLM Call (ollama / openai-compatible) ───
async function llm(prompt, system = '') {
  const res = await fetch('http://localhost:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'llama3',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt }
      ],
      stream: false
    })
  });
  const data = await res.json();
  return data.message?.content || '';
}

// ─── Source Tracker ───
class SourceTracker {
  constructor() { this.sources = []; this.index = new Map(); }
  
  add(url, title, excerpt) {
    if (this.index.has(url)) return this.index.get(url);
    const id = this.sources.length + 1;
    this.sources.push({ id, url, title, excerpt });
    this.index.set(url, id);
    return id;
  }
  
  getContext() {
    return this.sources.map(s => `[${s.id}] ${s.title}\n${s.excerpt}`).join('\n\n');
  }
  
  getReferences() {
    return this.sources.map(s => `[${s.id}] ${s.title} — ${s.url}`).join('\n');
  }
}

// ─── Main Research Loop ───
async function deepResearch(userQuery, onProgress) {
  const tracker = new SourceTracker();
  let totalChars = 0;
  
  onProgress?.({ phase: 'plan', message: 'Planning research strategy...' });
  
  // Step 1: Plan sub-queries
  const planPrompt = `Break this research question into 3-5 specific search queries. 
Return ONLY a JSON array of strings, nothing else.
Question: "${userQuery}"`;
  const planResult = await llm(planPrompt);
  let subQueries;
  try { subQueries = JSON.parse(planResult.match(/\[.*\]/s)?.[0] || '[]'); }
  catch { subQueries = [userQuery]; }
  
  onProgress?.({ phase: 'plan', subQueries });
  
  // Steps 2-4: Iterate search → extract → assess
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    onProgress?.({ phase: 'search', iteration, message: `Searching (pass ${iteration + 1})...` });
    
    for (const query of subQueries) {
      const results = await search(query);
      
      for (const result of results.slice(0, MAX_SOURCES_PER_QUERY)) {
        if (totalChars >= MAX_TOTAL_CHARS) break;
        
        onProgress?.({ phase: 'extract', url: result.url });
        const text = await extractText(result.url);
        
        if (text.length > 200) { // meaningful content
          tracker.add(result.url, result.title, text.slice(0, MAX_CHARS_PER_SOURCE));
          totalChars += text.length;
        }
      }
    }
    
    if (iteration < MAX_ITERATIONS - 1) {
      // Assess gaps
      onProgress?.({ phase: 'assess', message: 'Evaluating coverage...' });
      const assessPrompt = `Based on the collected sources below, identify what information is STILL MISSING 
to fully answer: "${userQuery}"
Return ONLY a JSON array of additional search query strings, or empty array if coverage is sufficient.
Sources so far cover: ${tracker.sources.map(s => s.title).join('; ')}`;
      const assessResult = await llm(assessPrompt);
      try {
        const newQueries = JSON.parse(assessResult.match(/\[.*\]/s)?.[0] || '[]');
        if (newQueries.length === 0) break;
        subQueries = newQueries;
      } catch { break; }
    }
  }
  
  // Step 5: Synthesize
  onProgress?.({ phase: 'synthesize', message: 'Writing research report...' });
  
  const synthPrompt = `Write a comprehensive research report answering: "${userQuery}"

Use inline citations [1], [2], etc. referencing the sources below.

SOURCES:
${tracker.getContext()}

Requirements:
- Use specific facts from sources with [N] citations
- Note contradictions between sources
- Identify areas where sources are insufficient
- Structure with headers and bullet points`;
  
  const report = await llm(synthPrompt, 'You are a research analyst. Write detailed, well-cited reports.');
  
  // Step 6: Assemble final output
  const finalReport = `${report}\n\n---\n## Sources\n${tracker.getReferences()}`;
  
  onProgress?.({ phase: 'complete', report: finalReport });
  return finalReport;
}

// ─── Usage ───
deepResearch('What are the best approaches to RAG in 2026?', (progress) => {
  console.log(`[${progress.phase}] ${progress.message || ''}`);
}).then(console.log);
```

### 5.3 Streaming Progress to Frontend (SSE, No Express)

```javascript
// Backend: SSE endpoint using Node.js built-in http
const http = require('http');

const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/deep-research')) {
    const query = new URL(req.url, 'http://localhost').searchParams.get('q');
    
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    
    const sendEvent = (data) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };
    
    await deepResearch(query, (progress) => {
      sendEvent(progress);
      if (progress.phase === 'synthesize') {
        // Stream tokens as they arrive
        sendEvent({ phase: 'token', text: progress.partialText });
      }
    });
    
    res.end();
  }
});

server.listen(3001);

// Frontend: consume SSE
async function startResearch(query) {
  const evtSource = new EventSource(`/api/deep-research?q=${encodeURIComponent(query)}`);
  
  evtSource.onmessage = (event) => {
    const data = JSON.parse(event.data);
    updateProgressUI(data); // your UI update function
    
    if (data.phase === 'complete') {
      evtSource.close();
      renderReport(data.report);
    }
  };
}
```

---

## 6. Streaming UX Patterns

### 6.1 Progress Indicator Pattern
```
┌─ Deep Research ─────────────────────────────────┐
│                                                  │
│  🔍 Planning research strategy...          ✓    │
│  ├─ Sub-query 1: "..."                    ✓    │
│  ├─ Sub-query 2: "..."                    ✓    │
│  └─ Sub-query 3: "..."                    ✓    │
│                                                  │
│  📖 Reading sources... (12/25)                  │
│  ├─ [1] Article Title — example.com      ✓    │
│  ├─ [2] Paper Title — arxiv.org          ✓    │
│  ├─ [3] Blog Title — blog.com            ⏳    │
│  └─ ...                                         │
│                                                  │
│  ✍️ Writing report...                            │
│  > The landscape of RAG systems has...          │
│  > evolved significantly in 2026 [1]...         │
│                                                  │
└──────────────────────────────────────────────────┘
```

### 6.2 Event Types for SSE Stream
```javascript
// Progress events to stream to client
{ type: 'plan', subQueries: ['...', '...'] }
{ type: 'search_start', query: '...', iteration: 1 }
{ type: 'source_found', source: { id: 1, title: '...', url: '...' } }
{ type: 'extracting', url: '...' }
{ type: 'extracted', sourceId: 1, charCount: 3200 }
{ type: 'assess', message: 'Evaluating coverage...' }
{ type: 'gap_found', newQueries: ['...'] }
{ type: 'synthesis_start' }
{ type: 'token', text: 'The ' }
{ type: 'token', text: 'findings ' }
{ type: 'complete', sourceCount: 15 }
{ type: 'error', message: 'Failed to extract: ...' }
```

---

## 7. Token Budget Management

### 7.1 The Problem
- Each source: ~2,000-8,000 tokens
- 10 sources × 5,000 tokens = 50,000 tokens just for context
- Plus system prompt, user query, output budget
- Most models: 8K-128K context window
- Must budget carefully

### 7.2 Budget Strategy

```javascript
const TOKEN_BUDGET = {
  // Assume ~4 chars per token
  model_context: 128000,
  system_prompt: 2000,
  user_query: 500,
  output_reserve: 16000,   // space for generated report
  safety_margin: 2000,
  
  get input_budget() {
    return this.model_context 
      - this.system_prompt 
      - this.user_query 
      - this.output_reserve 
      - this.safety_margin;
  },
  // ~107,500 tokens = ~430,000 chars available for sources
};

// Smart extraction with budget awareness
function budgetExtractedText(sources, maxChars) {
  // Prioritize: diversity of sources > depth of any single source
  const perSource = Math.floor(maxChars / sources.length);
  let total = 0;
  const budgeted = [];
  
  for (const source of sources) {
    const chunk = source.text.slice(0, perSource);
    budgeted.push({ ...source, text: chunk });
    total += chunk.length;
  }
  return budgeted;
}
```

### 7.3 Progressive Summarization (Advanced)
If source material exceeds budget, use a two-pass approach:

1. **Pass 1:** Extract full text from all sources
2. **Pass 2:** Ask LLM to summarize each source to N key facts
3. **Pass 3:** Use summarized facts as context for final synthesis

```javascript
async function summarizeSource(text, query) {
  return await llm(
    `Extract the 5 most important facts from this text relevant to: "${query}"\n\nText: ${text}`,
    'Be concise. Return numbered facts only.'
  );
}
```

### 7.4 Chunking Strategy
For very long research tasks that exceed any single context window:

```
Approach: "Map-Reduce" research
1. MAP phase: Run sub-queries in parallel, each producing a mini-report
2. REDUCE phase: Combine mini-reports into final synthesis

This lets each sub-query use full context window independently.
```

---

## 8. Recommended Minimal Stack

### For a self-contained deep research feature:

```
Dependencies (npm install):
  @mozilla/readability   — article text extraction (0 deps)
  jsdom                   — DOM for Readability (~2MB)
  
  OR:
  cheerio                 — lighter HTML parsing (~1MB)

Search (pick one):
  SearXNG (self-hosted)   — FREE, unlimited, no key
  Brave Search API        — $5/mo free credits, high quality
  Tavily API              — search + extract combined

Zero additional deps:
  Node.js built-in fetch  — HTTP requests
  Node.js built-in http   — SSE server
  EventSource (browser)   — SSE client
```

### Total new dependencies: **2 npm packages** (readability + jsdom)

---

## 9. Key Design Decisions

### Search Strategy
- **Primary: SearXNG** — self-hosted, free, no rate limits, aggregates multiple engines
- **Fallback: Brave Search** — free tier, high quality independent index
- **Specialized: Wikipedia API** — for factual/encyclopedic queries

### Content Extraction
- **Primary: Readability + jsdom** — highest quality, battle-tested (Firefox Reader View)
- **Fallback: cheerio** — for structured data extraction from non-article pages
- **No browser needed** — all server-side, no Playwright

### LLM Orchestration
- Use model's native tool calling if available (function calling)
- Otherwise, structured prompt engineering with JSON output parsing
- Each iteration: search → extract → assess in sequence
- Max 3 iterations to prevent runaway loops

### Progress Streaming
- SSE (Server-Sent Events) over WebSocket — simpler, auto-reconnects, one-way
- No Express needed — Node.js built-in `http` module
- Frontend: native `EventSource` API, zero deps

---

## Sources

### Kept
- **OpenAI — Introducing Deep Research** (https://openai.com/index/introducing-deep-research/) — defines the UX pattern, async model, citation approach
- **Gemini Deep Research Agent Docs** (https://ai.google.dev/gemini-api/docs/deep-research) — collaborative planning, streaming API, tool architecture, pricing
- **SearXNG Search API** (https://docs.searxng.org/dev/search_api.html) — self-hosted search, JSON format, parameters
- **Brave Search API** (https://brave.com/search/api/) — free tier details, endpoint info
- **Tavily API Docs** (https://docs.tavily.com/documentation/api-reference/endpoint/search) — REST API, search + extract, response format
- **Google Custom Search JSON API** (https://developers.google.com/custom-search/v1/overview) — free tier, discontinuation notice
- **DuckDuckGo Instant Answer API** (https://api.duckduckgo.com/) — tested live, confirmed limited to instant answers
- **Wikipedia REST API** (https://en.wikipedia.org/api/rest_v1/) — page/summary, page/html endpoints, rate limits
- **mozilla/readability** (https://github.com/mozilla/readability) — API, jsdom usage, parse output fields

### Dropped
- **Perplexity blog post** — returned 404, not available
- **OpenRouter deep research docs** — returned 404
- **gpt-researcher GitHub** — too heavy (full framework), contradicts minimal-dependency goal

---

## Gaps

1. **No live testing of extraction quality** — Readability + jsdom works well for articles but fails on JS-rendered SPAs. Could supplement with a lightweight headless approach (e.g., `happy-dom` as lighter jsdom alternative).
2. **LLM tool calling integration** — didn't explore how to leverage native function calling (OpenAI/Anthropic/Gemini format) for the search/extract loop vs. prompt-based orchestration.
3. **Caching strategy** — no research on caching search results or extracted content to reduce API calls and latency for repeated queries.
4. **Parallel vs sequential extraction** — the implementation shows sequential extraction but parallel `Promise.all()` would be faster. Trade-off: rate limiting vs speed.
5. **Source credibility scoring** — no mechanism to rank sources by trustworthiness (domain authority, publication date, etc.).
6. **Cost analysis for production use** — Gemini Deep Research is $1-7/task; self-hosted approach's main cost is LLM inference tokens. No precise comparison available.

### Suggested Next Steps
- Prototype the minimal implementation with SearXNG + Readability + local LLM
- Test extraction quality across 50+ diverse URLs
- Benchmark token usage per research task
- Evaluate `happy-dom` as lighter alternative to `jsdom` for Readability
- Design the SSE progress UI component for the chat interface
