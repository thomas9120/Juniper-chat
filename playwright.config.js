const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
	testDir: "./tests",
	timeout: 30_000,
	expect: {
		timeout: 5_000,
	},
	use: {
		baseURL: "http://localhost:3456",
		trace: "on-first-retry",
	},
	webServer: {
		command: "npm start",
		url: "http://localhost:3456/health",
		reuseExistingServer: true,
		timeout: 15_000,
	},
});
