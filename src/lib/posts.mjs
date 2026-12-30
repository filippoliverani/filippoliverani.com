import { getCollection } from "astro:content";

// The draft rule: a draft is built in `astro dev` only. Read the blog collection through here, never directly.
export async function getPublishedPosts() {
  const posts = await getCollection("blog", ({ data }) => import.meta.env.DEV || !data.draft);
  return posts.sort((a, b) => b.data.pubDate - a.data.pubDate || a.data.order - b.data.order);
}

// The date a post states to feeds, meta tags and structured data. An undated post states none: `pubDate` only orders it.
export const publishedOn = ({ data }) => (data.undated ? undefined : data.pubDate);
