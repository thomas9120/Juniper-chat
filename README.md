# Chat-Standalone

A self-contained web chat UI for any OpenAI-compatible API endpoint (e.g. llama.cpp server), with built-in web search powered by DuckDuckGo.

**Features:**

- Streaming chat with markdown rendering (code blocks, tables, headings, lists, etc.)
- Conversation history saved in `localStorage`
- Configurable sampler controls (temperature, top-p, top-k, min-p, repeat penalty, max tokens)
- **Three response modes** — Chat (no search), Web (single-shot search + answer), Deep (multi-step agentic research)
- **Deep Research** — iterative plan → search → assess → synthesize loop. LLM breaks your question into sub-queries, searches DuckDuckGo, reads pages in parallel, identifies gaps, and produces a cited report with inline `[N]` references
- Citation badges — clickable `[N]` markers in responses link to source cards with title, URL, and excerpt
- Optional search server (`server.js`) handles search queries and page text extraction with SSRF protection
- System prompt support
- Dark theme, responsive layout
- Undo / regenerate messages

## Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended)

## Install

```
npm install
```

Or on Windows, double-click `install.bat`.

## Usage

1. Start the search server and open the chat UI:

   ```
   npm start
   ```

   Or on Windows, double-click `run.bat`.

2. Click the **Settings** button in the top-right corner.
3. Enter your API endpoint URL (e.g. `http://localhost:8080/v1/chat/completions`), an optional API key, and a model name.
4. Start chatting.

The search server runs on `http://localhost:3456` by default. Change the port with `--port`:

```
node server.js --port 4000
```

## Files

| File | Description |
|------|-------------|
| `chat.html` | Full chat UI (single HTML file with inline CSS and JS) |
| `server.js` | Express server providing `/api/web-search` and `/api/fetch-page` endpoints |
| `package.json` | Node.js dependencies (express, cheerio) |
| `install.bat` | Windows helper to run `npm install` |
| `run.bat` | Windows helper to start the server and open the chat |

## License

MIT
