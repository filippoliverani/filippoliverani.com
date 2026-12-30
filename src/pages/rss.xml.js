import rss from "@astrojs/rss";
import { getPublishedPosts, publishedOn } from "../lib/posts.mjs";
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
      pubDate: publishedOn({ data }),
      link: `/blog/${id}/`,
    })),
  });
}
