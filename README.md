# filippoliverani.com

The source of [filippoliverani.com](https://filippoliverani.com), my personal site and blog.

It is an [Astro](https://astro.build) site, prerendered at build time. A Cloudflare Worker with no code of its own serves the result as static assets, and the pages ship no JavaScript. I use the same stack for [sheep-it](https://sheep-it.filippoliverani.com).

## Run it

You need Node 24, the version in `.node-version`.

```sh
npm ci
npm run dev
```

To see the production build, custom 404 page included:

```sh
npm run build && npm run preview
```

Restart the preview after each rebuild, it keeps the asset list it started with.

## Check a change

```sh
node --test ./*.test.mjs && npm run build
```

A wrong frontmatter field fails the build, and that is the only content check. CI runs the same two commands on every pull request and every push to `main`, and lints the workflows and the JavaScript.

## Write a post

A post is one markdown file in `src/content/blog/`. Its filename is its address, so `my-post.md` becomes `/blog/my-post/`.

```yaml
---
title: The title
description: One sentence for the blog list, the feed and search results.
pubDate: 2026-12-22
draft: true
---
```

`pubDate` sets the order of the blog list and the date in the feed, the meta tags and the structured data. The visible page does not show it. With `undated: true`, `pubDate` only sets the order. Posts with the same `pubDate` are ranked by `order`, lowest first. A post with `featured: true` is also listed under Writing on the home page. A draft shows in `npm run dev` only. Remove `draft` to publish it. The feed is at `/rss.xml`.

## Deploy

A push to `main` deploys. Cloudflare builds the site from its Git integration, so there is no deploy command to run by hand.

## Where things are

- `src/content/experience/` and `src/content/projects/` hold the two lists on the home page. Their fields are in `src/content.config.ts`.
- `src/site.mjs` has the name, role, bio and links at the top of the home page, and the site's title and description.
- `AGENTS.md` has the rules the site keeps, for people and coding agents.

## License

The code is under the MIT license, see `LICENSE`. The license does not cover the content: the posts and the other writing in `src/content/`, and the images in `src/assets/` and `public/`. I keep all rights to those. The Hanken Grotesk font files in `src/fonts/` are not mine: they are under the SIL Open Font License, see `src/fonts/OFL-Hanken-Grotesk.txt`.
