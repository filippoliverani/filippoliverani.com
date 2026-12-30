---
title: "Elasticsearch as a read model for a Rails storefront"
description: "Cold caches made listing and product pages slow. How I served them from the Elasticsearch index a Rails app already had, with a fallback to the database."
pubDate: 2026-12-23
undated: true
order: 3
featured: true
---

You can use Elasticsearch as a read model for the pages that cost the most to
build. Store the object the page renders inside the index document, rebuild it
in a background job when the data changes, and read it back without touching
Postgres. I did this on a storefront, for the product listing first and for the
product pages after it. This post covers the design, the
fallback, what I measured, and the cache-warming pipeline I deleted afterwards.

## The cold-cache cliff

The catalogue is localised per country, stock comes from several locations, and
it changes frequently. Built from the database, a listing or product page costs
thousands of queries.

Caching came first: key-based expiration, some fragment caching, and mostly
low-level caching in Redis. With warm caches a page needed tens of queries, and
response times were great on average. The average hid the other case. A stock
update expired the keys of a variant, its product and its categories, and the
next visitor waited for the rebuild inside the request. A hot key that expires
under load is a related problem with its own cure, which I described in
[Rails cache stampede: expire the cache key, don't delete it](/blog/expire-dont-delete-cache-keys/).

One detail of the old listing pointed at the fix. It already asked Elasticsearch
which variants matched, got ids back, and then loaded each variant from the
database to build the object the view renders. That second step was the
bottleneck every time the keys expired.

## The document is the presenter

The change was to index the result instead of the ids. Each document keeps the
fields that search needs and gains one more: the presenter the page renders,
serialized with MessagePack into a binary payload. With Searchkick it looks
roughly like this:

```ruby
def search_data
  {
    name: product.name,
    slug: product.slug,
    payload: Serializer.dump(ProductPresenter.new(product))
  }
end
```

Reading is the reverse. The controller asks a search service, the service asks
Elasticsearch, and the payload is deserialized into the same presenter class
with no database access. The view receives the same object either way.

Writing happens in Sidekiq. A stock change touches the product, the touch
enqueues a reindex job, and the job serializes the presenter again and updates
the document. The presenter is never rebuilt from scratch inside a request.

## The database fallback

The service falls back to the database when the index is empty or disabled, and
its callers see no difference:

```ruby
def find(slug)
  from_index(slug) || from_database(slug)
end

def from_index(slug)
  hit = search(slug)
  Serializer.load(hit["payload"]) if hit
rescue DeserializationError
  ReindexJob.perform_later(slug)
  nil
end
```

The `rescue` came later. A payload goes stale when a presenter class is renamed
or its schema changes, so deserializing now raises on a stale or corrupt
payload. The service returns nothing for that record, enqueues a reindex of it,
and the request is served from the database. A search request that fails on a
transport error ends in the same fallback, so a broken index degrades a page to
the slow path and the page still renders.

## Why the search engine

I had three reasons, and all of them are about what the app already had:

- Elasticsearch was in the stack. The app used it for product search, and some
  variant data was indexed already.
- The stack is boring on purpose: Rails, Hotwire, Postgres, Redis and
  Elasticsearch. I would rather give an existing tool a second job than add a
  new one.
- It runs as a managed service, so the team operates no cluster.

The alternative on the table was scaling the database, which can be complex and
expensive. I think that comparison deserves numbers before you choose: what a
larger database costs against what one more index costs.

## What I measured

I measured in a development environment with caches off, which is the cold path
and nothing else. On the listing page, the first version cut the average
uncached response time to about a seventh. When I presented the work to my
colleagues, the before and after showed about 99% fewer queries and about 97%
less load time, again in development with no cache. The warm path was already
fast, so these numbers say nothing about it.

## What it cost

The index became one more thing to keep in step with the cache. After a reindex
the Rails cache still held the old entries, and the product configurator and the
cart served stale data. A full reindex now touches products and categories when
it finishes, once, from a Sidekiq batch callback.

Reindexing on every stock change is also only as cheap as the changes are real.
I found zero-quantity stock movements being recorded every day, each one
starting the same cascade of expiry, and added a validation that rejects them.
I also tried touching a variant only when its stock crossed a threshold, and
later relaxed that to every change below the threshold, so the cache stays
fresh while stock is low.

## The pipeline I deleted

The app had a multi-step pipeline of jobs that refreshed and warmed the caches
incrementally. It was dated and it did not play well with the indexes, so I
removed it. A cache refresh now does two things: it clears the Rails cache and
enqueues a full reindex. Deploys run the same refresh, and pages keep loading
while the reindex is in progress.

All of this leaned on a search engine the app already ran, and I have not tried
it on a stack without one. If yours has one, and pages with this profile, I
would start where I did: one page, with its cold path measured before and
after.
