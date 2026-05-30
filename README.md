# Juniper Chat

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

## Quick Start with Docker

Docker is the recommended way to run Juniper Chat. It avoids a local Node.js setup and serves both the chat UI and the built-in search endpoints from one container.

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/)

### Build & Run

```bash
docker build -t juniper-chat .
docker run -p 3456:3456 juniper-chat
```

Open `http://localhost:3456` in your browser, click **Settings**, and enter your OpenAI-compatible endpoint URL.

### Custom Port

Map to a different host port:

```bash
docker run -p 8080:3456 juniper-chat
```

Then open `http://localhost:8080`.

### API Connectivity

The chat UI connects directly to your API endpoint from the **browser**. If your LLM server is running on the host machine, use the same URL you would use outside Docker, such as:

```text
http://localhost:8080/v1/chat/completions
```

## Usage

1. Open the app in your browser.
2. Click the **Settings** button in the top-right corner.
3. Enter your API endpoint URL, an optional API key, and a model name.
4. Start chatting.

The search server runs on `http://localhost:3456` by default inside the container.

## Manual Install

Use this path if you prefer to run Node.js directly instead of Docker.

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended)

### Install

```bash
npm install
```

Or on Windows, double-click `install.bat`.

### Run

```bash
npm start
```

Or on Windows, double-click `run.bat`.

### Custom Port

Change the search server port with `--port`:

```bash
node server.js --port 4000
```

### Stop the Server

On Windows, double-click `stop.bat` to stop the process listening on port `3456`.

## Files

| File | Description |
|------|-------------|
| `chat.html` | Full chat UI (single HTML file with inline CSS and JS) |
| `server.js` | Express server providing `/api/web-search` and `/api/fetch-page` endpoints |
| `package.json` | Node.js dependencies (express, cheerio) |
| `install.bat` | Windows helper to run `npm install` |
| `run.bat` | Windows helper to start the server and open the chat |
| `stop.bat` | Windows helper to stop the server on port `3456` |

## License

MIT
