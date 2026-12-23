---
title: "Rails redirect_back with params: keep the referer's query"
description: "Rails redirect_back silently ignores params. A short controller helper adds query parameters and an anchor to the referer URL and keeps the ones it has."
pubDate: 2020-12-01
---

Rails' `redirect_back` has no way to add query parameters or a fragment to the
URL it redirects to. It sends the browser to the `Referer` header as it is, and
if you pass it `params:`, it ignores them without an error. The same goes for
`redirect_back_or_to`, added in Rails 7.

## A redirect_back that accepts params

If you need to change that URL, you have to write your own solution. This is the
implementation I'm currently using:

```ruby
class ApplicationController < ActionController::Base
  # ...

  def redirect_to_back(fallback_location:, params: {}, anchor: nil, **options)
    uri = URI(url_from(request.referer) || url_for(fallback_location))
    query = Rack::Utils.parse_nested_query(uri.query).merge(params.deep_stringify_keys)
    uri.query = query.to_query.presence
    uri.fragment = anchor

    redirect_to(uri.to_s, **options)
  end
end
```

You call it like `redirect_back`, with the parameters and the anchor to add:

```ruby
redirect_to_back(fallback_location: orders_path, params: { sort: :date }, anchor: 'list')
```

## What it does with each referer

It keeps the query parameters the referer already has and adds yours on top.
When both have the same parameter, yours wins. These are the redirects of the
call above, on Rails 8.1.4.1:

| Referer | Redirects to |
| ------- | ------------ |
| `/products?page=2` | `/products?page=2&sort=date#list` |
| `/products?sort=price` | `/products?sort=date#list` |
| none | `/orders?sort=date#list` |
| a page on another host | `/orders?sort=date#list` |

Like `redirect_back`, it needs a `fallback_location` for the requests that
arrive without a referer. It also uses the fallback when the referer is on
another host, because the header comes from the client and you don't want to
redirect to wherever it says. That check is `url_from`, and it needs Rails 7 or
later.

## Other options and removed parameters

Any other option goes to `redirect_to`, so `notice:` and `status: :see_other`
work as usual. A parameter set to `nil` stays in the URL with no value. If you
want `nil` to remove it, call `compact` on the merged hash:

```ruby
uri.query = query.compact.to_query.presence
```
