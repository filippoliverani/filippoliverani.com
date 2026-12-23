import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import sitemap from "@astrojs/sitemap";

// A static site: images are made at build time and there are no sessions, so the Worker needs no Images or KV binding.
export default defineConfig({
  site: "https://filippoliverani.com",
  adapter: cloudflare({ imageService: "compile" }),
  session: false,
  integrations: [sitemap()],
  markdown: { shikiConfig: { theme: "github-light-high-contrast" } },
});
