---
title: "A Rails storefront behind a CDN: everything that broke"
description: "Full-page caching of Rails HTML at the CDN edge takes one header. Then CSRF tokens, flash, cookies, session timeouts and deploys break, one at a time."
pubDate: 2026-12-23
undated: true
order: 1
featured: true
---

Full-page caching of Rails HTML behind a CDN takes one header. On a large Rails
commerce app, where guests and signed-in customers browse the same pages, the
origin sends this on every page that opts in:

```http
Cache-Control: public, max-age=600, stale-while-revalidate=60
```

The work was in every place that assumed a page request reaches the origin. I
found eight of them, and I list them here in the order I met them.

## What the origin promises

Every response defaults to `private, no-store`, and a controller opts in to the
public header. I would not rely on the CDN leaving HTML alone by default. A
public response skips the session and strips every cookie. Admins get `private`,
so they never share an entry with customers. Signed-in customers share the
public entry with guests, since nothing in the page body depends on who they
are. A response that depends on the visitor's country is a problem of its own,
which I described in [When the CDN cache key is only the URL, geo redirects
break](/blog/cache-key-is-only-the-url/).

## 1. Per-user fragments

The cart count, the profile menu and the newsletter forms were part of the
layout. They moved into lazy Turbo frames: the cached page loads, then Turbo
asks small uncached controllers for the personal parts. The product page had one
more obstacle, an analytics event fired on the server for each view. The browser
now posts it to an events endpoint after the page loads.

## 2. Flash and private meta tags

Flash messages left the layout as well. A flash now travels in a signed cookie,
and a frame consumes it after the page loads. The private meta tags, the CSRF
token among them, moved to a `/session-data` endpoint that is `private, no-store` and
returns only meta tags, which a script injects into the head.

## 3. CSRF tokens in shared HTML

Once cached pages skipped the session, guests got a 422 when they added a
product to the cart. The hidden `authenticity_token` field was baked into HTML
that every visitor shared, and no session backed it. A Stimulus controller on
each form now overwrites the field with the visitor's own token just before
submit. On an uncached page both tokens are valid for the same session, so the
server accepts either. This sketch shows the idea:

```js
import { Controller } from "@hotwired/stimulus"

export default class extends Controller {
  // data-action="submit->csrf#refresh"
  refresh() {
    const token = document.querySelector('meta[name="csrf-token"]')?.content
    const field = this.element.querySelector('input[name="authenticity_token"]')
    if (token && field) field.value = token
  }
}
```

## 4. Safari reports what Chrome drops

The first version fetched `/session-data` again on every `turbo:load`. A navigation
aborts the fetch in flight, and Safari raises that abort to
`onunhandledrejection` as "Load failed", where Chrome drops it silently. The
error tracker was flooded. The page now keeps the fetched HTML in memory and
injects it again on later navigations. It fetches again only after a form
submit, which is when a login or a logout can change the answer.

## 5. Parallel frames race for cookies

Heroku's session affinity sets a cookie on every response, which stops the CDN
from caching HTML, so it had to go. Without it, and with the page itself served
from the edge, the first requests of a new visitor to reach the origin are
several frames in parallel. Each one created its own session, guest token and
analytics id, and the browser kept the last response. Warnings came back on
every page, and the cart identity changed between requests.

Identity cookies are now created only by `GET /session-data` and by mutating requests,
and every non-GET Turbo request waits for `/session-data` first. The page's
other GETs read those cookies and never create them. A "seen" flag that lived in the session moved to its own cookie,
because the browser merges cookies per name and sibling responses can no longer
erase it.

## 6. The session timeout returns through a frame

A customer who comes back with an expired session no longer reaches the origin
with a page navigation. The frames and the `/session-data` fetch arrive, and Devise's
timeout hook fails all of them at once. Two things went wrong. Devise stored a
frame's path as the place to return to, so after login the browser landed on a
partial with no layout. And the `/session-data` fetch followed the redirect to the login
page and memoised that HTML, which has no CSRF token, so the next login POST
failed CSRF validation until a full reload.

Frame and XHR requests no longer set the return location. The `/session-data` fetch is
marked as XHR, so Devise answers 401, and a redirected response is never
memoised.

## 7. Release skew

After a deploy the edge keeps serving the old release's HTML until its TTL runs
out, and at a Heroku preboot cutover the origin can serve two releases at once
for a short time. A script compared the page's revision with each Turbo response
and reloaded on any mismatch. When the response was the stale one, it cancelled
the navigation and reloaded a page that was already fresh, so the click was
lost. Responses now carry a release number that keeps growing across a rollback,
where a revision SHA has no order. The page reloads only when a response comes
from a newer release, once per version.

## 8. The purge a job lock dropped

A purge of all HTML is scheduled a few minutes after each release, so that it
fires after the preboot cutover. The purge job also had a uniqueness lock of the
same length, and the two together silently dropped any second purge pushed
inside the window. The lock is now a tenth as long.

Purges have a second trap. An endpoint that cached HTML still references has to
outlive the purge. Two frame endpoints were removed in a release that ran no
purge, and cached pages kept requesting them, and getting a 404, for the rest of
their TTL.

## What the edge serves

Over an ordinary week I counted the successful HTML responses on the paths that
the cache rule makes eligible, humans and crawlers together, and 34.6% of them
were edge hits. Just over half were bypasses, where the origin itself answered `private, no-store` on
an eligible path, for an admin or for a page that never opted in.

## Where I would start

Before turning the edge cache on, I would list every place where per-user state
enters the response: the session, the CSRF token, the flash, each cookie and the
release version. Each of them was a separate bug here.
