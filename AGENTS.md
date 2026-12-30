# filippoliverani.com

Filippo Liverani's personal site: a prerendered Astro site served by Cloudflare Workers static assets, on the stack of [sheep-it](https://github.com/filippoliverani/sheep-it)'s `site/`. The Worker has no code of its own. The 2020 Jekyll site is kept in a separate private repo and shares no history with `main`.

## Done means

```sh
node --test *.test.mjs && npm run build   # pass: fail 0, "Complete!", exit 0
```

Run `npm ci` first when `node_modules` is missing or older than `package-lock.json`. The built site is in `.cloudflare/output/v1/workers/default/assets`; `dist/` stays empty. CI (`.github/workflows/ci.yml`) runs the same gate, lints the workflows (zizmor, actionlint) and lints the JavaScript (`npx --yes oxlint@1.98.0 --deny-warnings`).

`npm run preview` serves the build, custom 404 included. Restart it after a rebuild: it keeps the asset list it started with.

## Invariants

- **No client JavaScript**: no `<script>` that runs, no `client:*`, no UI framework integration. The only `<script>` allowed is an `application/ld+json` data block, one per page: on the home page it describes the site's owner to search engines, on a blog post it describes the post. Write it through `src/lib/json-ld.mjs`. `rg -P '<script(?! type="application/ld\+json")'` on the built pages finds nothing.
- **English only**, and **contact is LinkedIn and GitHub only**: no email address, no form.
- **One stylesheet**, `src/styles/site.css`, with raw colour values only in `:root`. No Tailwind.
- **No TypeScript toolchain**: no `tsconfig.json`, `typescript` or `astro check`. The two `.ts` files (`cloudflare.config.ts`, `src/content.config.ts`) need none.
- **The GitHub repo is public, or about to be**: commit no secret, no email address, no resume or interview notes, nothing from `memory/`. `memory/` and `/resume.md` are git-ignored and stay so.

## Deploy

Pushing `main` deploys, through Cloudflare's Git integration; the build and deploy commands are set in the Cloudflare dashboard, not here. Never run `cf deploy` without `--dry-run`: deploys happen only through the Git integration.

```sh
CF_SEND_TELEMETRY=false npx cf deploy --prebuilt --dry-run   # pass: one binding, env.ASSETS
```

## Astro APIs

Copy from sheep-it's `site/` (linked above) where it has the mechanism. Otherwise check the `astro-docs` MCP server (`.mcp.json`) before writing the call.

## Content

- Career facts come from the resume, which is kept outside git at `memory/resume.md`. `src/content/experience/` and `src/content/projects/` hold the selection the site shows, so a new role goes in the resume first.
- Schemas are in `src/content.config.ts`. A frontmatter error fails the build, and that is the only content check.
- A blog post is one markdown file in `src/content/blog/`; its filename is its URL slug. With `draft: true` it is built in `astro dev` only.
- A post's `pubDate` orders the blog list and is stated in the feed, the meta tags and the structured data. With `undated: true` it only orders: the 16 posts first published together on 2026-12-23 carry it, and a new post does not. No post shows a date on the page, and no date is ever set to a day the post was not published.
- Posts that share a `pubDate` are ranked by `order`, lowest first: the 16 carry 1 to 16, and a new post needs none. The home page's Writing section lists the posts with `featured: true`, in blog-list order, and disappears when there is none.
- `src/lib/posts.mjs` is the only file that reads the `blog` collection. With no published post, the Blog nav link and the RSS `<link>` disappear and `/blog/` says "No posts yet" with `noindex`. This is intended.
