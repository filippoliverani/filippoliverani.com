---
title: "When the CDN cache key is only the URL, geo redirects break"
description: "One URL returned a page to some visitors and a geo redirect to the rest. With a URL-only CDN cache key, both answers were served to the wrong countries."
pubDate: 2026-12-23
undated: true
order: 7
---

When the CDN cache key is only the URL, a URL may be publicly cacheable only if
every visitor who can get a hit on it should see the same body. I took that rule
from an incident on a storefront where a page and a geo redirect shared one URL,
and the edge served each of them to the wrong countries.

## One URL, two answers

The storefront puts a locale prefix in its URLs, as in `/fr/fr/products/widget`,
and it also answers unprefixed URLs such as `/products/widget`. At the origin an
unprefixed URL has two answers:

- A visitor in the default locale gets a 200 with the default country's page.
  That covers the default country, countries the store does not serve, and
  visitors whose country is unknown.
- Everyone else gets a 302 to their own locale path. The locale comes from the
  URL, then the session, then the CDN's country header.

Both answers were correct, and they caused no trouble while every request
reached the origin. Then product, landing and configurator pages became publicly
cacheable. The edge keyed its cache on the URL alone, so once a default-locale
visitor or a crawler in the default country had stored the 200 under an
unprefixed URL, every country got a hit on it. A hit never reaches the origin,
and the geo redirect never ran. The other things that broke once pages were
served from the edge are in [A Rails storefront behind a CDN: everything that
broke](/blog/storefront-behind-a-cdn/).

## What visitors saw

All the symptoms came from that one cause, and they looked like separate bugs:

- The header showed the default country's flag and currency.
- Every link on the poisoned page stayed unprefixed.
- The locale switcher "didn't stick". It writes the session, and a hit ignores
  the session.
- The cart showed the visitor's real currency, because a POST always reaches the
  origin, so its totals disagreed with the prices on the configurator.

Link generation at the origin was never wrong. A cacheable 200 renders only when
the request path already equals its localised path, and a prefixed page renders
prefixed links.

## Redirects poison as well

The same bug ran in reverse. A request from outside the default country for an
unprefixed URL got the 302, which the origin marks `no-cache`. It matched a
second cache rule, which overrode the origin's TTL with a much longer one, so
the edge stored that redirect, and tiered caching spread it. A visitor in the
default country then got a hit on the 302 and landed on another country's
storefront. The session locale followed the URL, and it reproduced in a private
window and across devices.

## The mitigation that did not close the hole

The mitigation during the incident was a flag that stopped the origin from
marking pages as public. It did not close the hole. The second rule ignored the
origin's cache headers, so its entries stayed servable on every eligible path.

## The fix I rejected and the one I chose

The first fix that comes to mind mirrors the origin: list the countries the
store serves, and keep their visitors away from cached unprefixed URLs. I
rejected it. The list would live in the CDN and the countries are launched in
the app, so every newly launched country would silently reproduce the bug.

The chosen rule needs no list. In pseudocode:

```text
cache-eligible when:
  the path is on the cacheable list
  and (the path has a locale prefix
       or the visitor's country is the default country)
```

Prefixed paths stay cacheable for everyone, and unprefixed ones only for
visitors in the default country, who always get the 200. An unknown country
counts as "not default", so the origin decides. The accepted cost is that
visitors outside the default country lose edge caching on unprefixed URLs, and
the origin serves them a cheap 302.

The second rule got its own change and stopped storing redirects. That was safe
because a request from outside the default country only ever received a 302 on
an unprefixed URL, and a 200 stored from the default country was correct for the
only visitors who could look it up.

## Rolling it out

A corrected rule does not remove the poisoned entries. They live out their TTL
unless a purge follows. This is the order that was used, and the one I would
reuse for a similar rule change:

1. Change the rule through the CDN's API, which validates the expression.
2. Purge everything. Assets are fingerprinted, so this is safe.
3. Turn origin caching back on.
4. Verify from an IP in the default country and from one outside it.
5. Watch the origin request rate, the hit ratio and the currency complaints.

## Two invariants

I keep two rules from this, and any change to edge caching of localised URLs has
to preserve them:

- While the cache key is URL-only, a URL may be publicly cacheable only if every
  visitor who can get a hit on it should see the same body.
- Redirects must be un-storable in every rule. A cached redirect poisons just as
  badly in reverse.

I would also pin three cases in a request spec. An unprefixed GET from a
non-default country is a 302 and never public, the same GET from the default
country is a public 200, and a prefixed GET is a public 200 from any country.
