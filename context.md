# Code Context — Juniper Chat

## Files Retrieved
1. `chat.html` (full file, ~2742 lines) — Single-file SPA with inline CSS + JS. Contains all UI, markdown renderer, chat logic, web search orchestration, conversation persistence.
2. `server.js` (full file, ~260 lines) — Express server providing DuckDuckGo search + page text extraction endpoints.
3. `package.json` (full file) — Dependencies: `express`, `cheerio`.
4. `README.md` (full file) — Project description and usage docs.

## What Is Juniper Chat?

A self-contained, single-HTML-file chat UI that talks to any OpenAI-compatible API (e.g. llama.cpp server). Features streaming responses, markdown rendering, web search via DuckDuckGo, conversation history in localStorage, and configurable sampler controls. No build step, no framework — vanilla JS in a single HTML file.

## Project Structure

```
Juniper-chat/
├── chat.html          ← Entire frontend (HTML + CSS + JS)
├── server.js          ← Search backend (Express + Cheerio)
├── package.json       ← deps: express, cheerio
├── install.bat        ← npm install shortcut
├── run.bat            ← npm start shortcut
└── README.md
```

No React, no bundler, no framework. Pure vanilla JS IIFE.

## Architecture

### Frontend (`chat.html`)

**Layout (3-column):**
- **Left:** Conversation history panel (collapsible, localStorage-backed)
- **Center:** Chat messages area + input bar with send/stop/undo/regenerate
- **Right:** Settings sidebar — system prompt, web search config, sampler sliders

**Key State Variables (in IIFE closure):**
```js
let chatMessages = [];           // {role, content, sources?}[]
let chatStreaming = false;
let chatAbortController = null;
let currentConversationId = null;
let config = loadConfig();       // {baseUrl, apiKey, modelName, searchServerUrl}
```

**Chat Flow:**
1. User types → Enter key or Send button → `sendMessage(userText)`
2. User message pushed to `chatMessages[]`, rendered via `renderChatMessage("user", ...)`
3. If **web search enabled** (checkbox toggle):
   - POST to `searchServerUrl/api/web-search` with query
   - For top 3 results: POST to `searchServerUrl/api/fetch-page` to extract text
   - Builds a context string with numbered sources + excerpts (up to 3500 chars each)
   - Injects context into system prompt or prepends as system message
   - Renders source chips via `renderChatSources()`
4. POST to `config.baseUrl` (OpenAI `/v1/chat/completions`) with `{model, messages, stream: true, ...samplerParams}`
5. SSE streaming: reads `data: {...}` lines, extracts `choices[0].delta.content`, appends via `appendChatStreamToken()`
6. On `[DONE]`: calls `finalizeChatStreamMarkdown()` to re-render with full markdown
7. Saves conversation to localStorage

**Markdown Renderer:**
- Custom `renderMarkdown()` — handles code blocks, headings, blockquotes, tables, lists, inline formatting
- Uses `escapeHtml()` + placeholder pattern for code blocks
- No external markdown library

**Conversation Persistence:**
- localStorage key `chat_standalone_conversations` — array of `{id, title, messages[], systemPrompt, timestamp}`
- Max 50 conversations, auto-pruned

**Sampler Controls:**
- Temperature, Top-P, Top-K, Min-P, Repeat Penalty, Max Tokens
- Read from DOM sliders via `getSamplerParams()`, spread into API body

### Backend (`server.js`)

Express server on port 3456 (configurable via `--port`).

**Endpoints:**
| Endpoint | Input | Output |
|----------|-------|--------|
| `POST /api/web-search` | `{query, maxResults?}` | `{ok, results: [{title, url, snippet}]}` |
| `POST /api/fetch-page` | `{url}` | `{ok, url, text}` |
| `GET /health` | — | `{ok: true}` |

**Search Implementation:**
1. Fetches DuckDuckGo Lite HTML (`https://lite.duckduckgo.com/lite/?q=...`)
2. Parses with cheerio, extracts `a.result-link` + `.result-snippet`
3. Falls back to DDG instant answer API if Lite returns nothing
4. URL dedup, SSRF protection (blocks private IP ranges)

**Page Fetching:**
1. Validates URL is public (SSRF protection)
2. Follows up to 5 manual redirects
3. Downloads up to 512KB, converts to readable text via `htmlToReadableText()`
4. Truncates to 12000 chars max

## Web Search Integration (Current — Single-Shot)

The web search flow is **one-shot**: search once, fetch pages once, inject context, then LLM answers. There is **no multi-step/agentic loop**.

**How context is injected** (`sendMessage()` around line 2062):
```js
// Builds numbered source context
const context = "You have fresh web search context below. Answer the user's question using these sources. Cite source numbers like [1] or [2]..."
    + contextParts.join("\n\n---\n\n");

// Injected into system message or prepended
if (hasSystemMsg) {
    messages[0].content = messages[0].content.trimEnd() + "\n\n" + context;
} else {
    messages.unshift({ role: "system", content: context });
}
```

**Search config:**
- Toggle: `#chat-web-search-toggle` checkbox
- Max results: `#chat-web-search-max-results` (1-10, default 5)
- Pages fetched: hardcoded max 3 (`Math.min(results.length, 3)`)
- Page text truncation: 3500 chars per page in context

## Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| `express` | ^4.18.0 | HTTP server for search endpoints |
| `cheerio` | ^1.0.0 | HTML parsing for DDG results + page text extraction |

No frontend dependencies. No build tools.

## Integration Points for Deep Research Mode

### Where to Hook In

1. **`sendMessage()` function** — The core chat function. A "deep research" mode would wrap or replace the single-shot web search block with an iterative agentic loop.

2. **Web search block** (lines ~2062-2150 in chat.html) — Currently a linear: search → fetch → inject → LLM. A multi-step mode would loop this with the LLM deciding whether more research is needed.

3. **`server.js` endpoints** — `/api/web-search` and `/api/fetch-page` are already clean REST endpoints. A deep research agent would call these repeatedly.

4. **Message rendering** — `renderChatMessage()`, `setChatWebStatus()`, `renderChatSources()` already support status updates and source chips during streaming. Could be extended to show "Research step 1/5...", intermediate findings, etc.

5. **`chatMessages[]` state** — Currently flat user/assistant pairs. Deep research would need to track intermediate research steps (search queries, extracted facts, reasoning).

### Key Constraints

- **No framework** — All vanilla JS. No state management library. State lives in closure variables.
- **Single HTML file** — All code in one file. Adding significant new logic will bloat it further. Consider extracting JS to separate files.
- **No plugin system** — Everything is hardcoded. Adding a mode system (normal/deep research) needs a mode selector UI + mode-dependent dispatch in `sendMessage()`.
- **localStorage only** — No server-side state. Conversation history limited by localStorage size (~5-10MB).
- **Streaming assumes single response** — The SSE reader expects one `[DONE]`. Multi-step research would need to handle multiple LLM calls within one "turn" from the user's perspective.

### Suggested Hook Points

| What | Where | How |
|------|-------|-----|
| Mode selector UI | Near `#chat-web-search-toggle` in input area | Add radio/toggle: Normal / Web Search / Deep Research |
| Research loop | Inside `sendMessage()` | Replace linear search block with iterative agent loop |
| Step status | `setChatWebStatus()` | Extend to show "Step 1/5: Searching for..." |
| Research state | New variable alongside `chatMessages[]` | Track `{step, query, findings, sources}[]` per research turn |
| Server endpoints | `server.js` | Already sufficient; may need `/api/web-search` to support more result types |
| UI for intermediate results | `renderChatMessage()` | Render research steps as collapsible sections within the assistant bubble |

## Start Here

Open `chat.html` and search for `async function sendMessage(` — that's the main entry point for the entire chat + search flow. The web search block inside it (starting around the `if (webSearchEnabled)` check) is the integration point for a deep research mode.
