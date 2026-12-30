---
title: "The Elasticsearch 429 that was not about result size"
description: "A long search string made Elasticsearch reserve half the heap before running a fuzzy query. How I disproved the obvious cause and then bounded the input."
pubDate: 2026-12-23
undated: true
order: 12
---

An Elasticsearch 429 with `circuit_breaking_exception` and "Data too large" is
not always about a large response. The one I hit came from a crawler that kept
requesting a search URL with a very long search string, and Elasticsearch
refused the query before running it. The page still rendered, slowly, through a
fallback search. The error said that this one request wanted to reserve about
half the heap.

## The obvious hypothesis

The search asked for up to 10,000 hits, each carrying a large serialized payload
in `_source`, so result size was the first reading. Why an index would carry
such a payload is the subject of [Elasticsearch as a read model for a Rails
storefront](/blog/elasticsearch-as-a-read-model/). The fixes on the table were a
lower limit and a search without the payload. The error also named the `query`
phase, which proves little, because with one shard Elasticsearch fetches inside
it.

I wrote one disproof check per hypothesis and ran both on a throwaway local
node:

- Result size: `match_all` with `size: 10000` and full `_source`, over 3,000
  documents carrying a 30 KB payload each. It returned a 92 MB response and no
  breaker tripped.
- Query estimate: the failing fuzzy query with `size: 0` and `_source: false`.
  It still answered 429, with the same bytes reserved.

## What the breaker charges

Since version 9.5, Elasticsearch estimates the memory of a fuzzy query before
running it and charges the estimate to the request circuit breaker. The
estimate grows with the byte length of the search string. In the source I read,
with one edit allowed, that is about 24.6 KB per byte of token plus about 55 KB
per token. The class calls its result a "coarse, conservative upper bound", so
the 429 is a refusal and no memory is allocated.

Searchkick multiplied it. With `misspellings: { below: 1 }` it retries a query
that matched nothing with fuzziness on, and that retry sent 8 fuzzy `match`
clauses across the four search fields. Locally, one long string reserved 34% of
the heap and a string half as long again reserved 51%, so the estimate grew in
step with the length. The local run reproduced the production message.

## Two messages, one cause

Two breakers can refuse the estimate. The request breaker's default limit is 60%
of the heap, and an estimate above it fails with `[request] Data too large`. The
parent breaker's default is 95%, counted as heap in use plus the new
reservation, so a smaller estimate on a busy node fails with
`[parent] Data too large`. We saw both messages in production. Each carries
`data for [query]`, a label Elasticsearch emits before it collects any
document.

## The bound

I cut the search string to a fixed length where it enters the app, so the query,
the fallback and everything downstream see the same bounded value. The
alternatives were multipliers. Fuzziness on half the fields halves the estimate
per byte, and a larger heap raises a limit that a longer string still reaches.
Blocking the crawler removes one client and leaves the input unbounded.

What I would keep is the habit of writing the disproof before the fix. A lower
limit and a search without the payload were both reasonable, and neither would
have changed this error.
