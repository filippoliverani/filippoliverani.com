---
title: "Launch day got slow at a quarter of peak: cache purge storm"
description: "A Rails app slowed down before its traffic peak, with idle servers. Every CMS publish purged the edge, the view fragments and the content cache at once."
pubDate: 2026-12-23
undated: true
order: 11
---

On a product launch day, a Rails storefront got slow at about a quarter of the
traffic it then handled at the peak without trouble. The cause was a cache purge
on every CMS publish: each one cold-started the edge, the view fragments and the
content cache at once. More servers would not have helped, and
my first reading of the job traces was wrong.

## Slow before the peak

The peak minute of the launch carried 2.3 times the requests of the busiest
minute in an ordinary two-week window, most of them small per-user requests
behind cached pages, and mean latency stayed low through it. The degradation
came earlier, while the request rate was between a fifth and under a third of
that peak. Mean latency peaked at three to four and a half times the mean it
would have during the burst, and the latency and Apdex monitors warned. The
share of server errors stayed flat.

## The servers were idle

The app was running two and a half times its usual number of web servers that
day. Postgres never used more than 6% of its connections, the web servers did
not swap, and Heroku reported no memory or timeout errors. Capacity was idle, so
adding servers would have changed nothing.

## Every publish was a cold start

The marketing team was publishing in the CMS, about four times within the
lifetime of one cached page at the edge. Each publish called a webhook, and the
job behind it did three things at once:

- It cleared every content cache.
- It expired every view fragment, the product and variant fragments included.
- It scheduled a purge of all HTML at the edge.

An edge miss then arrived at an origin with nothing warm. The render fetched
each linked CMS document with its own API call, one after the other, and in one
cold trace of a landing page those serial calls took more than half of the time.
View fragments normally hide the per-variant queries, and Postgres time rose to
4.7 times its baseline. But part of that load came from elsewhere. When I
split the per-variant queries by process, between 72% and 82% of them, depending
on the query, came from reindex jobs that ran on the workers in the same window.

## My first reading was wrong

The refresh job had a uniqueness lock with a ten-minute window, so a burst of
publishes should have collapsed into a few runs. It did not, and my first note
said that two runs had overlapped, which would have meant a broken lock.

No two runs overlapped. The event I had read as a second run was a push with no
run behind it: the lock had dropped a duplicate, as designed. The explanation is
in how the lock ends. Sidekiq Enterprise releases a unique lock when the job
succeeds, and `unique_for` is only the upper bound:

```ruby
class ContentRefreshJob < ApplicationJob
  # Held until the job succeeds, for 10 minutes at most
  sidekiq_options unique_for: 10.minutes
end
```

A refresh run took under 1% of those ten minutes. So the lock deduplicated for
that long, and nearly every publish got its own run.

## What changed

The direction was to make a publish cheap, so that a burst of them stops
mattering:

- A publish no longer expires view fragments. A fragment that renders CMS
  content has the content's version in its key, a digest of the ids and
  publication dates of every attached document, so it rotates when one of them
  changes.
- Content is purged by id. The webhook passes the published document ids, and a
  job walks the links upward to every document that embeds them and expires only
  those entries.
- Linked documents are fetched in batches.
- The lock is released when the job starts (`unique_until: :start`), so a
  republish that arrives during a run is queued and not dropped.

I rejected putting document ids in the cache keys through a pointer entry, which
adds a read to every content request, and a stored reverse index from documents
to keys. The job builds that map in memory from one scan of the CMS repository,
uses it once and drops it.

## What I would check first

I have no figures from a later launch to show the effect, so this is a diagnosis
and a direction. What I would reuse is the first check. Before scaling a slow
site, I would put the latency curve next to the request rate. If latency
degrades before the load arrives and the servers are idle, I would look for
whatever empties the caches, and for who triggers it. When it is one hot key and
not the whole cache, the cure is smaller: [Rails cache stampede: expire the
cache key, don't delete it](/blog/expire-dont-delete-cache-keys/).
