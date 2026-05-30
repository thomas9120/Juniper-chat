const { expect, test } = require("@playwright/test");

async function configureMockedChat(page) {
	await page.addInitScript(() => {
		localStorage.setItem(
			"chat_standalone_config",
			JSON.stringify({
				baseUrl: "http://localhost:3456/v1/chat/completions",
				apiKey: "",
				modelName: "mock-model",
				searchServerUrl: "http://localhost:3456",
			}),
		);
		localStorage.setItem("chat_standalone_research_mode", "deep");
	});

	await page.route("**/v1/chat/completions", async (route) => {
		const body = route.request().postDataJSON();
		if (!body.stream) {
			const system = body.messages?.[0]?.content || "";
			const content = system.includes("research planner")
				? "not json, but fallback should use the original query"
				: "[]";
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					choices: [{ message: { content } }],
				}),
			});
			return;
		}

		await route.fulfill({
			contentType: "text/event-stream",
			body:
				'data: {"choices":[{"delta":{"content":"Mock research answer [1]."}}]}\n\n' +
				"data: [DONE]\n\n",
		});
	});

	await page.route("**/api/web-search", async (route) => {
		await route.fulfill({
			contentType: "application/json",
			body: JSON.stringify({
				ok: true,
				results: [
					{
						title: "Strong source",
						url: "https://example.com/report?utm_source=x#intro",
						snippet: "Juniper deep research quality source",
					},
					{
						title: "Duplicate tracked URL",
						url: "https://example.com/report?utm_medium=y",
						snippet: "Duplicate result",
					},
					{
						title: "Snippet fallback",
						url: "https://other.example/news",
						snippet: "Fallback snippet still usable",
					},
				],
			}),
		});
	});

	await page.route("**/api/fetch-page", async (route) => {
		const { url } = route.request().postDataJSON();
		if (url.includes("other.example")) {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({ ok: false, error: "fetch failed" }),
			});
			return;
		}
		await route.fulfill({
			contentType: "application/json",
			body: JSON.stringify({
				ok: true,
				url,
				finalUrl: "https://example.com/report",
				title: "Fetched strong source",
				contentType: "text/html",
				status: 200,
				length: 1800,
				text: "Juniper deep research quality source with substantial fetched evidence.",
			}),
		});
	});
}

test("deep research helper functions normalize, fallback, and rank sources", async ({
	page,
}) => {
	await page.goto("/");

	const result = await page.evaluate(() => {
		const helper = window.JuniperResearchTest;
		const tracker = new helper.SourceTracker();
		tracker.add("https://example.com/report?utm_source=x#intro", "A", "text");
		const selected = helper.selectResearchSources(
			[
				{
					title: "A",
					url: "https://example.com/report?utm_medium=y",
					snippet: "juniper source",
				},
				{
					title: "B",
					url: "https://fresh.example/research",
					snippet: "juniper fresh source",
				},
			],
			[
				{
					status: "fulfilled",
					value: {
						ok: true,
						text: "juniper research evidence ".repeat(80),
						finalUrl: "https://example.com/report",
						title: "A",
						length: 1800,
					},
				},
				{
					status: "fulfilled",
					value: {
						ok: true,
						text: "juniper fresh research evidence ".repeat(80),
						finalUrl: "https://fresh.example/research",
						title: "B",
						length: 2000,
					},
				},
			],
			"juniper research",
			tracker,
		);
		return {
			fallback: helper.normalizeSearchQueries(null, "original question", 5),
			url: helper.normalizeResearchUrl(
				"https://example.com/report/?utm_source=x&keep=1#intro",
			),
			bestDomain: selected[0].domain,
		};
	});

	expect(result.fallback).toEqual(["original question"]);
	expect(result.url).toBe("https://example.com/report?keep=1");
	expect(result.bestDomain).toBe("fresh.example");
});

test("deep research completes with mocked search, fetch, and model calls", async ({
	page,
}) => {
	await configureMockedChat(page);
	await page.goto("/");

	await page.locator("#chat-input").fill("Evaluate Juniper deep research");
	await page.getByRole("button", { name: /^send$/i }).click();

	await expect(
		page.locator(".chat-message.assistant .chat-bubble").last(),
	).toContainText("Mock research answer [1].");
	await expect(page.locator(".chat-sources").last()).toContainText(
		"Fetched strong source",
	);
	await expect(page.locator(".chat-sources").last()).toContainText(
		"Snippet fallback",
	);
	await expect(page.locator("#btn-chat-send")).toBeVisible();
});
