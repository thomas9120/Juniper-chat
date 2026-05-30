const { expect, test } = require("@playwright/test");

test("loads the standalone chat UI", async ({ page }) => {
	await page.goto("/");

	await expect(page).toHaveTitle(/Chat/);
	await expect(page.locator("#btn-config-open")).toBeVisible();
	await expect(page.locator("#chat-input")).toBeVisible();
	await expect(page.getByRole("button", { name: /^send$/i })).toBeVisible();
});

test("search server health endpoint is available", async ({ request }) => {
	const response = await request.get("http://localhost:3456/health");

	await expect(response).toBeOK();
	expect(await response.json()).toEqual({ ok: true });
});

test("side panels can collapse, persist, and reopen", async ({ page }) => {
	await page.goto("/");

	await expect(page.locator("#chat-val-max-tokens")).toHaveText("4096");

	await page.locator("#btn-collapse-history").click();
	await page.locator("#btn-collapse-sidebar").click();

	await expect(page.locator(".app-body")).toHaveClass(/history-collapsed/);
	await expect(page.locator(".app-body")).toHaveClass(/settings-collapsed/);
	await expect(page.locator("#btn-open-history")).toBeVisible();
	await expect(page.locator("#btn-open-sidebar")).toBeVisible();

	await page.reload();

	await expect(page.locator(".app-body")).toHaveClass(/history-collapsed/);
	await expect(page.locator(".app-body")).toHaveClass(/settings-collapsed/);

	await page.locator("#btn-open-history").click();
	await page.locator("#btn-open-sidebar").click();

	await expect(page.locator(".app-body")).not.toHaveClass(/history-collapsed/);
	await expect(page.locator(".app-body")).not.toHaveClass(/settings-collapsed/);
	await expect(page.locator("#chat-history-panel")).toBeVisible();
	await expect(page.locator("#chat-sidebar")).toBeVisible();
});
