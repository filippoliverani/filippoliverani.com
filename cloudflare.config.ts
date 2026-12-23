import { defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "filippoliverani-com",
		compatibilityDate: "2026-12-22",
		assets: { notFoundHandling: "404-page" },
	},
});
