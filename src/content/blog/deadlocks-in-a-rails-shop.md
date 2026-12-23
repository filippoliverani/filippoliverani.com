---
title: "A field guide to Rails deadlocks: five sources, five fixes"
description: "ActiveRecord::Deadlocked has more than one cause. Five sources from one Solidus shop, from stock callbacks to a touch cascade, with the fix for each one."
pubDate: 2026-12-23
---

Rails deadlocks all raise `ActiveRecord::Deadlocked`, and they do not all have
the same cause. On a large Rails commerce app built on Solidus, with Postgres
and Sidekiq, I fixed deadlocks from five different sources. The standard advice,
a consistent lock order, was the fix for one of them. This is the list, with
what each source looked like and what removed it.

## 1. Stock updates that fan out through callbacks

An inventory sync API created stock movements, and each one ran `after_save` and
`after_touch` callbacks that updated products, variants and categories.
Concurrent calls for related items ended up writing the same rows.

I removed the callbacks that had no need to run on every update, and took a
pessimistic lock on the stock item. The proof was a loop like this one, run
against the endpoint until it finished without a deadlock:

```bash
for i in $(seq 1 100); do
  curl -s -o /dev/null -w '%{http_code}\n' -X POST "$URL" -d "$BODY" &
done
wait
```

## 2. Inventory finalization and lock order

When an order completes, Solidus finalizes its inventory units: it groups them
by variant and updates the stock of each group. The fix is a patch to that class
that sorts the units by variant before grouping them, so concurrent checkouts
update stock in one order. I did not write it. A colleague had met the same
deadlock on another Solidus store and had run the patch in production for a
long time.

The same family came back in a job that touched incomplete orders in batches.
Concurrent runs took row locks on overlapping orders in conflicting order, and
one `touch_all` without the batching fixed it.

## 3. Checkout racing the payment webhook

The payment provider's webhook can be processed while the customer is still
moving through the checkout steps, or being redirected to the confirmation
page. Two code paths then change the same order and its payments. Both now take
a row lock on the order first:

```ruby
order.with_lock do
  # change the order and payment state
end
```

`with_lock` opens a transaction and runs `SELECT ... FOR UPDATE` on the row, so
the second writer waits for the first. It brought one follow-up bug: after an
error has aborted that transaction, an `ensure` block can no longer write to
the order.

## 4. Jobs enqueued before the commit

`after_save` and `after_touch` callbacks run before the surrounding transaction
commits. A job enqueued there can start updating the same record, in its own
transaction, while the first one is still open. I met this one when Sidekiq
worked through a large batch of jobs after an out-of-memory error.

The fix at the time was to enqueue those jobs with a 10-second delay. The later
touch jobs are enqueued from `after_commit`, where I would put them today. The
same change taught me that a Sidekiq capsule with one thread keeps jobs
sequential inside one process only. Every worker process gets its own capsule,
so I configured it on a single process.

## 5. A touch cascade over a tree

A product change has to bump `updated_at` on its categories and on all their
ancestors, so that cached fragments expire. One job did this with a single
multi-row `touch_all` over the ancestors of a list of ids. A multi-row `UPDATE`
takes its row locks in plan order, so two jobs that share rows can deadlock.
Every ancestor set contains the root, so every pair of jobs shared rows. A bulk
import in the admin, firing a commit callback per product, is what set it off.

Deduplication should have thinned those jobs. They were unique jobs, but the
unique lock is built from the job arguments, and an array of ids matches only
the identical array. During the incident, jobs with array arguments
deduplicated far less often than jobs taking a single record.

The fix removes the cycle. A cascade job takes one id and enqueues one leaf job
per ancestor, and each leaf runs one single-row `update_column`. A transaction
that holds one row lock and asks for no other cannot be part of a deadlock
cycle, so there is no lock order left to maintain. Two details hold it together:

- The leaf uses `update_column`, never `touch`. A `touch` fires `after_touch`,
  which enqueues the cascade again, forever.
- Jobs are enqueued with a 2-minute wait and stay unique for 10 minutes, so
  repeated saves of one product collapse into one job per row.

The cost is crash safety. Leaf jobs do not retry, so a failed one loses that
row's touch until the next change, or until the cache TTL runs out. How I decide
what a failed job should do is in [Background jobs in Rails: design every job to
run twice](/blog/background-jobs-in-rails-lessons-learned/).

I first built a transactional outbox in Postgres: a table of dirty ids, drained
by one debounced job with an ordered `FOR UPDATE`. It was crash-safe and it
still lost, because the fan-out needed no migration and less code. The prototype
left me three measured traps:

- `insert_all` against a unique index blocks the producer, for seconds in my
  test, while a concurrent `DELETE` of the same key is uncommitted.
- `create_table id: false, primary_key: [...]` silently creates no primary key.
- `connection.select_values` goes through the query cache, so a
  `DELETE ... RETURNING` read that way returns ids already consumed on the
  second call.

I also rejected limiting the job to a concurrency of 1. Every `UPDATE` still
runs, and only the symptom goes away.

For the next deadlock, I would ask four things in order: which callbacks write
when this row is saved, whether a job can start before the commit, whether two
writers can take the same locks in different orders, and whether the write can
be split until each transaction holds one row lock.
