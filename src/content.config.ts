import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const markdown = (name) => glob({ base: `./src/content/${name}`, pattern: "**/*.md" });

const experience = defineCollection({
  loader: markdown("experience"),
  schema: z.object({
    company: z.string(),
    role: z.string(),
    start: z.coerce.date(),
    // Absent means the role is current.
    end: z.coerce.date().optional(),
    location: z.string().optional(),
    url: z.string().url().optional(),
    highlights: z.array(z.string()).max(4).default([]),
  }),
});

const projects = defineCollection({
  loader: markdown("projects"),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    url: z.string().url().optional(),
    repo: z.string().url().optional(),
    tech: z.array(z.string()).default([]),
    order: z.number(),
  }),
});

const blog = defineCollection({
  loader: markdown("blog"),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    // True keeps the date out of the feed, the meta tags and the structured data; pubDate still orders the list.
    undated: z.boolean().default(false),
    // Ranks the posts that share a pubDate, lowest first.
    order: z.number().default(0),
    // True lists the post in the home page's Writing section.
    featured: z.boolean().default(false),
    draft: z.boolean().default(false),
  }),
});

export const collections = { experience, projects, blog };
