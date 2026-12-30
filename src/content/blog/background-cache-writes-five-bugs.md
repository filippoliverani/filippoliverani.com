---
title: "Async cache writes in Rails: five bugs in a thread pool"
description: "Moving Rails.cache.write to a thread pool takes one line and breaks five things, from write order to return values. The probes that show it, and the fix."
pubDate: 2026-12-23
undated: true
order: 2
featured: true
---

Async cache writes in Rails take one line: move `Rails.cache.write` to a thread
pool and return `true`. That line breaks five things. A delete loses to an
earlier write, the second of two writes loses to the first, `unless_exist`
returns `true` for a key that exists, a later mutation of the value is stored,
and a failed write is logged nowhere.

I know because I shipped that line in
[rails-fast-cache](https://github.com/filippoliverani/rails-fast-cache), a gem
that makes cache writes return before the backend has stored the value. The
request stops waiting for Redis, which is the whole point. For two major
versions the gem did it with a thread pool, and in the second one `write` looked
like this:

```ruby
def write(name, value, options = nil)
  rails_fast_cache_scheduler.post { perform_async_write { super(name, value, options) } }
  true
end
```

The scheduler was a `Concurrent::ThreadPoolExecutor` with three threads. The
specs were green. Then I wrote down what a caller is allowed to expect from
`write`, turned each expectation into a probe, and ran every probe 20 times
against version 2.0.2.

## What breaks when cache writes run on a thread pool

Four of the five bugs have a probe, and each probe failed 20 runs out of 20.
A probe uses a value of a few megabytes where it needs the first write to be
slow, and `flush` waits for the pool to drain.

```ruby
# 1. A delete loses to an earlier write
cache.write(key, big)
cache.delete(key)
cache.flush
cache.read(key) # => big, 20 runs out of 20

# 2. The second write loses to the first
cache.write(key, big)
cache.write(key, "v")
cache.flush
cache.read(key) # => big, 20 out of 20

# 3. unless_exist lies
cache.write(key, 1)
cache.flush
cache.write(key, 2, unless_exist: true) # => true, 20 out of 20

# 4. A later mutation is stored
list = [1]
cache.write(key, list)
list << 2
cache.flush
cache.read(key) # => [1, 2], 20 out of 20
```

The first two are the same bug seen from two sides. A pool runs jobs on
whichever thread is free, so two operations on one key have no order, and
`delete` was never queued at all: it ran on the calling thread while the write
it should have followed was still waiting. The third is a return value that
cannot be known yet, since `write` answered `true` before the backend had
decided anything. The fourth comes from serializing on the pool thread, which
reads the object after the caller has moved on and changed it.

The fifth bug was quieter. The gem copied the store's logger when the store was
built. An app that assigns `Rails.cache.logger` can only do it afterwards, so a
failed background write was logged nowhere.

The pool's configuration made the second bug worse. It used the `:caller_runs`
fallback policy, so when the queue was full the newest write ran on the calling
thread, ahead of every older write still queued. Under load, the wrong order
became the normal case.

## Lanes keep the writes to one key in order

Version 3.0 replaces the pool with lanes. A lane is one thread with its own
queue, and a key always hashes to the same lane, so two writes to one key can
never overtake each other.

The contract I had broken is small: operations on one key happen in the order
they were called, and anything that returns a result waits for the writes queued
before it. Throughput has nothing to do with it. This is the core of the lanes,
simplified from
[`lanes.rb`](https://github.com/filippoliverani/rails-fast-cache/blob/main/lib/rails-fast-cache/lanes.rb):

```ruby
def post(key, job)
  lane = @lanes[key.hash % @lanes.size]
  lane.mutex.synchronize do
    lane.changed.wait(lane.mutex) while lane.jobs.size >= @max_queue
    lane.jobs << [key, job]
    lane.pending[key] += 1
    lane.changed.broadcast
  end
end

def wait(key)
  lane = @lanes[key.hash % @lanes.size]
  lane.mutex.synchronize do
    lane.changed.wait(lane.mutex) while lane.pending.key?(key)
  end
end
```

Three decisions follow from the contract:

- A full lane blocks the caller. Running the write on the calling thread would
  bring the ordering bug back, and dropping it would lose data.
- `delete`, `increment`, `decrement` and `write(..., unless_exist: true)` call
  `wait(key)` and then run on the calling thread. They return what Rails
  returns, and they raise where Rails raises.
- `write` serializes the value on the calling thread and queues the bytes. The
  caller can mutate the object freely afterwards.

I also tried running `delete` inside the lane and handing the result back. It
fails for a reason that surprised me: Rails keeps its request-local cache per
thread, so a delete executed on the lane thread leaves the request's own copy in
place.

## What the fix costs on the calling thread

Serializing on the caller gives back part of the gain. When I measured the
prototype against a local Redis with a 4 KB value, 100 `write` calls took 6.24 ms
on a plain `RedisCacheStore`, 0.06 ms on 2.0.2 and 2.92 ms with lanes. The old
version was fast because it deferred work it had no right to defer. What remains
is the network round trip, and that is the part worth moving off the request.
In exchange, the same four probes against 4.1.0 fail 0 runs out of 20.

## Two more bugs, found while fixing

The first sketch of a lane had its own bug: a job that raised killed the lane
thread, later jobs for that lane stayed queued, and the next `flush` without a
timeout hung. The worker now rescues the error and reports it. I reported it
with `warn` at first and saw nothing, because `RUBYOPT=-W0` silences
`Kernel#warn`, and plenty of production environments set it. The line goes to
`$stderr` directly now.

Shutdown had a race too. A job posted while a lane thread was exiting could be
stranded, 20 times out of 20 when I forced the timing and 0 times out of 500 when
I left it to the scheduler. Restarting the thread when it is no longer `alive?`
looked like the fix and missed a window, since an exiting thread still reports
`alive?` for a moment. The worker now clears its own reference under the lane's
mutex before it exits.

## Write the probes first

Making a synchronous API asynchronous changes its contract, and the parts that
break are ordering and return values, long before throughput. A green suite told
me nothing here, because no spec wrote one key twice or deleted a key it had
just written. If you are about to do the same, I would write the probes first:
for each thing the synchronous call guarantees, one script that fails when the
guarantee is gone, run enough times to see a race. Background jobs make a
similar trade, which I covered in [Background jobs in Rails: design every job to
run twice](/blog/background-jobs-in-rails-lessons-learned/).
