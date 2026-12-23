import rss from "@astrojs/rss";
import { getPublishedPosts } from "../lib/posts.mjs";
import { SITE } from "../site.mjs";

export async function GET(context) {
  const posts = await getPublishedPosts();
  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site,
    items: posts.map(({ id, data }) => ({
      title: data.title,
      description: data.description.replaceAll("`", ""),
      pubDate: data.pubDate,
      link: `/blog/${id}/`,
    })),
  });
}
