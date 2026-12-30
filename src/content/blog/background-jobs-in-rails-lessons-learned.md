---
title: "Background jobs in Rails: design every job to run twice"
description: "What running Sidekiq behind a large Rails app taught me: what to move off the request, how to write jobs that survive a rerun, and which queues to drop."
pubDate: 2026-12-23
undated: true
order: 9
---

Background jobs in Rails run more than once, wait in a queue for longer than you
planned, and sometimes never finish. Most of what I learned running Sidekiq
behind a large Rails commerce app comes from accepting those three facts while I
write the job. The rest is infrastructure: a Redis that never evicts, workers
scaled on how long jobs wait, and queues you can drop in an emergency.

## What to move to the background

Three questions decide whether a piece of work should leave the request, and one
yes is enough:

- Does it take longer than your average response time?
- Does it call an external service?
- Can the user do without the result right now?

I treat the second as a rule, because anything that crosses the network is
unreliable, and work on large files usually belongs there too. The third leaves
room for feedback: the request can answer "I'm working on it" and the job
completes the work later. Response times get lower and more predictable, since a
request that only enqueues a job has two outcomes, the job was accepted or it
wasn't.

## Design every job to run twice

Nearly every queue system guarantees that a job runs at least once, and gives no
guarantee that it runs only once. So for each job I ask what happens if it runs
ten times in ten minutes. Some jobs are idempotent by nature. Others need a
check, a row lock or a transaction, and each of those takes work, so I would
decide job by job.

```ruby
class SendReceiptJob < ApplicationJob
  def perform(order_id)
    order = Order.find(order_id)

    order.with_lock do
      next if order.receipt_sent_at?

      ReceiptMailer.with(order:).receipt.deliver_now
      order.update!(receipt_sent_at: Time.current)
    end
  end
end
```

The lock keeps two copies of the job from sending at the same moment, and the
check turns a second run into a no-op. A crash between the send and the update
still sends the receipt twice, and for a receipt I would accept that. Row locks
have a failure of their own when jobs take them in different orders, and I
collected the cases I met in [A field guide to Rails deadlocks: five sources,
five fixes](/blog/deadlocks-in-a-rails-shop/).

Uniqueness, a guarantee that only one copy of a job exists, looks like a
shortcut around all this. It is hard to get right in a queue system, it needs
locks and checks of its own, and I think it is rarely worth the resources. I
would make the job idempotent and accept concurrency. When the real worry is too
many jobs at once, a throttle that caps how many run in a time interval is
enough most of the time.

## Pass identifiers, not state

The job above takes an `order_id`, not an order. Arguments sit in Redis until a
worker picks the job up, and when that happens depends on how much is in the
queue. A job that carries a copy of the record runs with data that may be stale
by then, and an identifier makes it load the current state. The exception is a
value object, which has no state to go stale and can travel whole when it is
small. Sidekiq accepts simple JSON types, and Active Job adds GlobalID for
records and custom serializers for everything else.

## Keep each job small

A worker that picks up an hour of work is stuck for that hour. I would give each
job the smallest piece that makes sense on its own and let later jobs build on
the results. For a report, one job computes a line or a partial result and
another aggregates them, as in a map and reduce.

## Decide what a failure does

Sidekiq retries a failed job by itself with exponential backoff, and that often
leaves enough time to fix the bug and deploy, so the next retry runs the fixed
code. I still set retries per job, because some errors can't be fixed by trying
again:

```ruby
class PaymentEventJob < ApplicationJob
  sidekiq_options retry: 2
  discard_on ActiveRecord::RecordNotFound

  def perform(payment_reference, event_type)
    Payment.find_by!(reference: payment_reference).apply_event(event_type)
  end
end
```

This is the shape of a job that handles a payment provider's webhooks. A payment
missing from the database leaves nothing to process, so the job is discarded.
Two retries are enough for any other error, because the provider is quick and
an error that repeats on the second one would repeat on a third.

Two more habits belong here. A job that changes several records does it in a
transaction, so a failure leaves no half-finished work behind. And a job that
keeps failing ends in the dead set, Sidekiq's dead-letter queue, which keeps it
for six months by default. From there you can fix it, retry it by hand or
contact the customer.

A worker that crashes mid-job can still lose it. Sidekiq's paid versions can
close that gap, at the price of extra calls to Redis and some performance, and I
would pay it only when losing a job is unacceptable.

## Redis and workers

Sidekiq keeps every job in Redis, so that Redis should be a dedicated instance,
separate from your cache. A cache evicts keys under memory pressure and a job
store must not. When Redis can't take a job, I want an error.

For a first worker count, Little's law is a good start:

```text
workers = average job execution time × jobs enqueued per second
```

After that you monitor and tune. For autoscaling I would watch the queue and
ignore execution time, since a growing queue is what tells you the workers are
saturated.

A Sidekiq process uses one CPU core, so I run one process per container and
choose the container by memory, which is usually the limit. Threads per process
default to 5 and are worth tuning against memory and CPU. Rails pools its
database connections, and with many workers I would add a pooler closer to the
database, such as PgBouncer.

## Queues you can afford to drop

Sidekiq splits work into queues with different weights. The app I work on has a
critical queue, a default one for what users trigger, such as emails, and a
low-priority one for analytics and metrics. Search indexing and price updates
got queues of their own, because they pile up, they are not urgent and a
separate queue lets us watch them.

The split also drives scaling. Our autoscaler adds workers when jobs wait too
long in the critical and default queues, and the low-priority ones never trigger
it.

The split paid off during launches. In a few emergencies the low-priority queues
grew too large, we flushed them, and it wasn't a problem. This works only when
the priorities were set beforehand so that you can keep payments and
communications and drop everything else. I would choose every new job's queue by
asking whether that queue could be deleted in an emergency.
