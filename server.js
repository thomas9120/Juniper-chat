/**
 * Web Search Server for Standalone Chat
 * =======================================
 * Provides DuckDuckGo search + page text extraction.
 * The chat.html calls these endpoints when web_search is enabled.
 *
 * Endpoints:
 *   POST /api/web-search   {query, maxResults?} → {ok, results[]}
 *   POST /api/fetch-page   {url} → {ok, text}
 *
 * Run:  node server.js [--port 3456]
 */

const express = require("express");
const cheerio = require("cheerio");
const { createHash } = require("crypto");
const path = require("path");

const PORT =
	parseInt(
		process.argv.find((a) => a.startsWith("--port="))?.split("=")[1],
		10,
	) ||
	parseInt(process.argv[process.argv.indexOf("--port") + 1], 10) ||
	3456;

const SEARCH_TIMEOUT = 20_000;
const FETCH_TIMEOUT = 20_000;
const MAX_PAGE_CHARS = 12000;
const FETCH_BYTES = 512 * 1024;
const USER_AGENT =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use("/docs", express.static(path.join(__dirname, "docs")));

app.get("/", (req, res) => {
	res.sendFile(path.join(__dirname, "chat.html"));
});

// ── CORS (allow the chat.html from anywhere) ──
app.use((req, res, next) => {
	res.setHeader("Access-Control-Allow-Origin", "*");
	res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
	res.setHeader("Access-Control-Allow-Headers", "Content-Type");
	if (req.method === "OPTIONS") return res.status(204).end();
	next();
});

// ── SSRF protection ──
const PRIVATE_RANGES = [
	/^127\./,
	/^10\./,
	/^172\.(1[6-9]|2\d|3[01])\./,
	/^192\.168\./,
	/^169\.254\./,
	/^0\./,
	/^::1$/,
	/^fc00:/,
	/^fe80:/,
	/^localhost$/i,
	/^0\.0\.0\.0$/,
	/^\[::\]$/,
	/^\[0:.*\]$/,
];

function isPrivateHost(hostname) {
	return PRIVATE_RANGES.some((r) => r.test(hostname));
}

function validatePublicUrl(urlStr) {
	let parsed;
	try {
		parsed = new URL(urlStr);
	} catch {
		return { ok: false, error: "Invalid URL" };
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
		return { ok: false, error: "Only http/https URLs allowed" };
	if (!parsed.hostname) return { ok: false, error: "URL missing hostname" };
	if (isPrivateHost(parsed.hostname))
		return { ok: false, error: "Blocked: non-public address" };
	return {
		ok: true,
		hostname: parsed.hostname,
		port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
	};
}

// ── HTML → readable text (mirrors Python ReadableHTMLParser) ──
const BLOCK_TAGS = new Set([
	"article",
	"blockquote",
	"br",
	"dd",
	"div",
	"dl",
	"dt",
	"figcaption",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"header",
	"li",
	"main",
	"nav",
	"ol",
	"p",
	"pre",
	"section",
	"table",
	"td",
	"th",
	"tr",
	"ul",
]);
const SKIP_TAGS = new Set(["script", "style", "nosvg", "svg", "noscript"]);

function htmlToReadableText(html) {
	try {
		const $ = cheerio.load(html);
		// Remove skip-tag content
		for (const tag of SKIP_TAGS) $(tag).remove();
		$(
			"header, footer, nav, aside, form, iframe, [role='navigation'], [aria-hidden='true'], .nav, .navbar, .menu, .footer, .sidebar, .share, .social, .comments, .cookie, .newsletter, .advertisement, .ad",
		).remove();

		const candidates = [
			"article",
			"main",
			"[role='main']",
			".article",
			".post",
			".entry-content",
			".content",
		];
		let root = $("body");
		let bestScore = 0;
		for (const selector of candidates) {
			$(selector).each((_, el) => {
				const candidate = $(el);
				const text = candidate.text().replace(/\s+/g, " ").trim();
				const paragraphCount = candidate.find("p").length;
				const score = text.length + paragraphCount * 250;
				if (score > bestScore) {
					bestScore = score;
					root = candidate;
				}
			});
		}

		const parts = [];
		function walk(el) {
			if (el.type === "text") {
				const text = $(el).text().trim();
				if (text) parts.push(text);
			}
			if (el.type === "tag") {
				const tagName = el.tagName.toLowerCase();
				if (BLOCK_TAGS.has(tagName)) parts.push("\n");
				$(el)
					.contents()
					.each((_, child) => walk(child));
				if (BLOCK_TAGS.has(tagName)) parts.push("\n");
			}
		}
		root
			.contents()
			.each((_, el) => walk(el));
		const text = parts
			.join(" ")
			.replace(/[ \t\f\r]+/g, " ")
			.replace(/\n\s+/g, "\n")
			.replace(/\n{3,}/g, "\n\n")
			.trim();
		return text;
	} catch {
		// Regex fallback
		const text = html
			.replace(/<script[\s\S]*?<\/script>/gi, " ")
			.replace(/<style[\s\S]*?<\/style>/gi, " ")
			.replace(/<[^>]+>/g, " ")
			.replace(/&[^;]+;/g, " ")
			.replace(/\s+/g, " ")
			.trim();
		return text;
	}
}

function extractPageTitle(html, fallbackUrl) {
	try {
		const $ = cheerio.load(html);
		const title =
			$("meta[property='og:title']").attr("content") ||
			$("meta[name='twitter:title']").attr("content") ||
			$("title").first().text() ||
			$("h1").first().text() ||
			fallbackUrl;
		return title.replace(/\s+/g, " ").trim();
	} catch {
		return fallbackUrl;
	}
}

// ── POST /api/web-search ──
app.post("/api/web-search", async (req, res) => {
	const query = String(req.body.query || "").trim();
	if (!query) return res.json({ ok: false, error: "No query", results: [] });

	let maxResults = parseInt(req.body.maxResults, 10) || 5;
	if (maxResults < 1) maxResults = 1;
	if (maxResults > 10) maxResults = 10;

	try {
		// Use DuckDuckGo lite HTML endpoint
		const searchUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
		const resp = await fetch(searchUrl, {
			headers: { "User-Agent": USER_AGENT },
			signal: AbortSignal.timeout(SEARCH_TIMEOUT),
		});
		if (!resp.ok)
			return res.json({
				ok: false,
				error: `DDG returned ${resp.status}`,
				results: [],
			});

		const html = await resp.text();
		const $ = cheerio.load(html);
		const results = [];
		const seen = new Set();

		// DDG lite returns results in a table with class "result"
		// Each result row has .result-link (title+url) and .result-snippet
		$("a.result-link").each((i, el) => {
			if (results.length >= maxResults) return false;
			const href = $(el).attr("href");
			if (!href) return;
			// DDG lite often wraps real URLs behind redirects; extract from query param
			let url;
			try {
				const p = new URL(href.startsWith("//") ? "https:" + href : href);
				// Check if it's a DDG redirect URL
				if (
					p.hostname.includes("duckduckgo.com") &&
					p.searchParams.has("uddg")
				) {
					url = p.searchParams.get("uddg");
				} else if (
					p.hostname.includes("duckduckgo.com") &&
					p.searchParams.has("u")
				) {
					url = p.searchParams.get("u");
				} else {
					url = href;
				}
			} catch {
				url = href;
			}

			// Remove trailing slash for dedup
			const cleanUrl = url.replace(/\/+$/, "");
			// Validate
			const valid = validatePublicUrl(cleanUrl);
			if (!valid.ok) return;
			if (seen.has(cleanUrl)) return;
			seen.add(cleanUrl);

			const snippet =
				$(el).closest("tr").next("tr").find(".result-snippet").text().trim() ||
				"";
			const title = $(el).text().trim() || cleanUrl;
			results.push({ title, url: cleanUrl, snippet });
		});

		// If lite returned nothing, try the v2 instant answer API
		if (results.length === 0) {
			const apiResp = await fetch(
				`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
				{
					headers: { "User-Agent": USER_AGENT },
					signal: AbortSignal.timeout(SEARCH_TIMEOUT),
				},
			);
			if (apiResp.ok) {
				const data = await apiResp.json();
				if (data.RelatedTopics) {
					for (const topic of data.RelatedTopics) {
						if (results.length >= maxResults) break;
						if (topic.Result) {
							const $r = cheerio.load(topic.Result);
							const link = $r("a").first();
							const url = link.attr("href");
							if (url) {
								const absUrl = url.startsWith("http")
									? url
									: `https://duckduckgo.com${url}`;
								const valid = validatePublicUrl(absUrl);
								if (valid.ok && !seen.has(absUrl)) {
									seen.add(absUrl);
									results.push({
										title: link.text().trim() || absUrl,
										url: absUrl,
										snippet: topic.Text || "",
									});
								}
							}
						}
					}
				}
				if (data.AbstractURL && data.AbstractText) {
					const valid = validatePublicUrl(data.AbstractURL);
					if (valid.ok && !seen.has(data.AbstractURL)) {
						results.unshift({
							title: data.AbstractTitle || data.AbstractURL,
							url: data.AbstractURL,
							snippet: data.AbstractText,
						});
					}
				}
			}
		}

		return res.json({ ok: true, query, results });
	} catch (err) {
		return res.json({
			ok: false,
			error: `Search failed: ${err.message}`,
			results: [],
		});
	}
});

// ── POST /api/fetch-page ──
app.post("/api/fetch-page", async (req, res) => {
	const url = String(req.body.url || "").trim();
	if (!url) return res.json({ ok: false, error: "No URL provided" });

	const valid = validatePublicUrl(url);
	if (!valid.ok) return res.json({ ok: false, error: valid.error });

	// Follow max 5 redirects manually (like Python version)
	let currentUrl = url;
	for (let attempt = 0; attempt < 5; attempt++) {
		try {
			const resp = await fetch(currentUrl, {
				headers: {
					"User-Agent": USER_AGENT,
					Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.2",
				},
				redirect: "manual",
				signal: AbortSignal.timeout(FETCH_TIMEOUT),
			});

			if (resp.status >= 300 && resp.status < 400) {
				const location = resp.headers.get("Location");
				if (!location)
					return res.json({
						ok: false,
						error: "Redirect missing Location header",
					});
				currentUrl = new URL(location, currentUrl).href;
				const nextValid = validatePublicUrl(currentUrl);
				if (!nextValid.ok)
					return res.json({ ok: false, error: nextValid.error });
				continue;
			}

			const buffer = Buffer.from(await resp.arrayBuffer()).slice(
				0,
				FETCH_BYTES,
			);
			const contentType = resp.headers.get("Content-Type") || "";
			// Try to detect charset from Content-Type
			let text;
			const charsetMatch = contentType.match(/charset\s*=\s*([^;]+)/i);
			const charset = charsetMatch ? charsetMatch[1].trim() : "utf-8";
			try {
				text = new TextDecoder(charset).decode(buffer);
			} catch {
				text = buffer.toString("utf-8");
			}

			let readable = htmlToReadableText(text);
			if (readable.length > MAX_PAGE_CHARS) {
				readable =
					readable.slice(0, MAX_PAGE_CHARS).replace(/\s+\S*$/, "") +
					"\n\n... (source excerpt truncated)";
			}
			const title = extractPageTitle(text, currentUrl);
			return res.json({
				ok: true,
				url: currentUrl,
				finalUrl: currentUrl,
				title,
				contentType,
				status: resp.status,
				length: readable.length,
				text: readable || "(page returned no readable text)",
			});
		} catch (err) {
			return res.json({ ok: false, error: `Failed to fetch: ${err.message}` });
		}
	}
	return res.json({ ok: false, error: "Too many redirects" });
});

// ── Health ──
app.get("/health", (req, res) => res.json({ ok: true }));

// ── Start ──
app.listen(PORT, () => {
	console.log(`\n  Web Search Server running at http://localhost:${PORT}`);
	console.log(`  Endpoints:`);
	console.log(`    POST /api/web-search   {query}  →  DuckDuckGo search`);
	console.log(`    POST /api/fetch-page   {url}    →  Page text extraction`);
	console.log(`    GET  /health           →  Health check\n`);
});
