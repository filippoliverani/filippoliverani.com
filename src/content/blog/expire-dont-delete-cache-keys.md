---
title: "Rails cache stampede: expire the cache key, don't delete it"
description: "Deleting a hot cache key sends every request to recompute it. Expire it and race_condition_ttl serves the old value. What that costs on Redis, measured."
pubDate: 2026-12-23
undated: true
order: 6
---

Deleting a hot cache key is a reliable way to cause a Rails cache stampede:
every request that needs it misses at the same moment and recomputes it. If the
value takes a few seconds of database work, you have just scheduled that work
once per concurrent request. Rails already has the cure, `race_condition_ttl`,
and `delete` is what switches it off. So when your data changes, I would mark
the entry as expired and leave it in place.

## What race_condition_ttl needs to stop a stampede

`race_condition_ttl` needs one thing: an expired entry has to be there.
`Rails.cache.fetch` accepts the option, and when a reader finds an expired
entry, it pushes the entry's expiry a few seconds into the future, recomputes
the value, and writes it. The readers that arrive in the meantime get the old
value, so one request pays for the recompute and nobody waits.

A deleted key leaves nothing stale to serve, and every reader takes the miss
path. With an entry that is expired and still in place, the first reader
recomputes and the rest are shielded. This works one key at a time, and expiring
every key at once is still a cold start, as in [Launch day got slow at a quarter
of peak: cache purge storm](/blog/launch-day-slow-at-a-quarter-of-peak/).

## Expiring a cache key with plain Rails

You can do this with plain Rails: read the entry, write it back with an expiry in
the past. It works, and it has two costs.

The value travels to your app and back just to change a timestamp. In my
benchmark, marking 1,000 entries of a 20 KB HTML fragment this way took 93.6 ms
against a local Redis, where deleting them took 1.2 ms. It is also a read
followed by a write, so a fresh value that another process stores in between is
replaced by the old one, already expired. That costs one extra recompute, which
is tolerable, but it is the opposite of what the write intended.

## Patching 8 bytes inside Redis

A serialized Rails cache entry starts with a short header, and the expiry sits in
it as an 8-byte float at a fixed offset. So the server can change it without
anybody reading the value. In
[rails-fast-cache](https://github.com/filippoliverani/rails-fast-cache), `expire`
runs a Lua script that does this for 100 keys per call. Simplified, for one key:

```lua
local head = redis.call('GETRANGE', key, 0, 10)
local expires_at = struct.unpack('<d', string.sub(head, 4, 11))
if expires_at < 0 or expires_at > now then
  redis.call('SETRANGE', key, 3, expired_bytes)
  redis.call('PEXPIRE', key, ttl, 'LT')
end
```

`SETRANGE` overwrites the expiry, and `PEXPIRE` caps how long the stale entry
stays, at twice the `race_condition_ttl`. The same 1,000 entries take 6.2 ms.

That layout is an internal detail of Rails, and nothing promises it will stay.
So the store runs a probe when it is built: it serializes an entry through its
own coder, patches the same 8 bytes in Ruby, deserializes the result, and checks
that the expiry changed and the value and version did not. If the probe fails,
because of a custom coder or a Rails version with another layout, the store
falls back to reading and rewriting each entry.

## The MSETEX optimisation that cost more than it saved

Sending fewer commands made the script slower, most of all on large values, and
heavier on replicas and on disk. The first script sent about four commands per
entry. Redis 8.4 added `MSETEX`, which writes many keys in one command, and with
it the script went from 4,010 commands per 1,000 entries to 1,030. That looked
like a clear win to me, and my first timing for small values agreed.

The benchmark and a review of the change measured what the command count hides.
`MSETEX` has no way to patch part of a value, so the script now rewrites each
value whole inside the server. On Redis 8.12:

| Measure | `SETRANGE` | `MSETEX` |
| ------- | ---------- | -------- |
| Time for 1,000 entries of 10 KB | 5.2 ms | 38.4 ms |
| Time for 1,000 entries under 100 bytes | 5.9 ms | 9.1 ms |
| Append-only file growth, 1,000 entries of 10 KB | 98,070 bytes | 10,088,470 bytes |
| Replication stream, 500 entries of 100 KB | 48,925 bytes | 50,044,648 bytes |
| Extra memory, one batch of 100 values of 1 MB | 5 MB | 303 MB |
| Server blocked by that batch, single run | 1.4 ms | 355 ms |

Every replica and the append-only file receive the whole value again, where
before they received about 100 bytes per entry, whatever its size. My README said the value never moves over the
network, and with a replica that sentence had become false.

I kept `MSETEX`, because a budget on commands per entry was the requirement I
was working to, and I corrected the README to state the cost next to the gain. A
server without the command, such as Valkey, takes the `SETRANGE` path. If
you cache large values on a replicated Redis, I would check these numbers
against your value sizes before moving to Redis 8.4.

## What I would keep from this

Two things, I think. Invalidation should leave something stale behind, because
the protection against a stampede is the old value. And "commands sent" is a
proxy: before you optimise it, measure what the server does with each command,
on the replica and on disk as well as on the clock.
