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
