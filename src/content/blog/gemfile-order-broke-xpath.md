---
title: "Gemfile order broke XPath: Nokogiri, libvips and a preload"
description: "A Nokogiri XPath SyntaxError in the worker only, with web and the test suite green: one auto-required gem above Nokogiri in the Gemfile was the cause."
pubDate: 2026-12-23
---

After a dependency bump on a large Rails commerce app, every background job that
read a rich text body raised a `Nokogiri::XML::XPath::SyntaxError`:

```text
ERROR: Invalid expression: .//*:action-text-attachment | self::*:action-text-attachment
```

The web process ran the same release without one such error, and the test suite
was green. The cause was one auto-required gem listed above `nokogiri` in the
Gemfile.

## What the bump changed

Since 4.8.3, Solidus no longer depends on a backend for `image_processing`, so
the bump named `ruby-vips` in the Gemfile. The Solidus upgrade notes say to add
it with `--require=false`. The diff left auto-require on, and the line sat above
`gem 'nokogiri'`.

Nothing else pointed at the selector. Nokogiri and Action Text were at the same
versions on both sides of the bump. The content was ruled out too, because the
error comes from compiling the XPath, before any document is matched.

## Why only the worker

In the worker, four things happen in order:

1. The worker starts through Sidekiq Enterprise's `sidekiqswarm`, which calls
   `Bundler.require(:default)` in the parent process before the Rails app loads.
   Bundler requires gems in Gemfile order.
2. `ruby-vips` came first. Requiring it opens libvips through FFI, and libvips
   links the system libxml2, so that library's symbols enter the process.
3. Nokogiri loads next. Its precompiled gem carries its own patched libxml2, but
   on Linux the dynamic linker resolves the symbols to the copy already loaded.
4. Nokogiri decides at compile time that its libxml2 has a patch for wildcard
   namespaces. For an HTML5 document it turns the CSS selector
   `action-text-attachment` into the XPath `*:action-text-attachment`, and the
   system library, which has no such patch, rejects it.

The web process and the test suite boot through `config/application.rb`, which
requires the Action Text engine before `Bundler.require`. Nokogiri was already
loaded there when vips arrived.

I reproduced it outside the app, in a Linux container with nokogiri, ruby-vips
and a libvips linked to the system libxml2 2.15.2:

```ruby
order = ARGV.fetch(0)
if order == 'vips-first'
  require 'vips'
  require 'nokogiri'
else
  require 'nokogiri'
  require 'vips'
end

puts "order=#{order} libxml compiled=#{Nokogiri::LIBXML_COMPILED_VERSION} loaded=#{Nokogiri::LIBXML_LOADED_VERSION}"
begin
  html = '<div><action-text-attachment sgid="x"></action-text-attachment></div>'
  puts "GREEN css matched #{Nokogiri::HTML5.fragment(html).css('action-text-attachment').size}"
rescue StandardError => e
  puts "RED #{e.class}: #{e.message}"
end
```

Run once per order, it prints:

```text
order=nokogiri-first libxml compiled=2.13.9 loaded=21309
GREEN css matched 1
WARNING: Nokogiri was built against libxml version 2.13.9, but has dynamically loaded 2.15.2
order=vips-first libxml compiled=2.13.9 loaded=21502
RED Nokogiri::XML::XPath::SyntaxError: ERROR: Invalid expression: .//*:action-text-attachment | self::*:action-text-attachment
```

The last line is the error from the worker, character for character. The warning
above it names the cause at boot. It goes to stderr, and when I searched the
worker's logs for it I found nothing.

## Moving the line was not the fix

Moving the line below `gem 'nokogiri'` works, and it breaks again the next time
somebody sorts the Gemfile or adds a similar gem. I set what the upgrade notes
ask for:

```ruby
gem 'ruby-vips', require: false
```

Active Storage and `image_processing` require vips themselves when they need it,
after Nokogiri. A regression spec replays the worker's preload in a subprocess:

```ruby
script = <<~RUBY
  Bundler.require(:default)
  warnings = Nokogiri::VersionInfo.instance.warnings
  abort warnings.join if warnings.any?
  print Nokogiri::HTML5.fragment('<action-text-attachment></action-text-attachment>')
    .css('action-text-attachment').size
RUBY

output, status = Open3.capture2e('bundle', 'exec', 'ruby', '-e', script)

expect(status).to be_success, output
expect(output).to end_with('1')
```

The warning and the selector go wrong on Linux only. On macOS each library binds
to its own libxml2, and the vips-first order matched with no warning when I ran
it there. The spec also asserts that Nokogiri comes before vips in
`$LOADED_FEATURES`, a check that does not depend on the linker.

The XPath error was the visible part. Every Nokogiri call in the worker was
running against a libxml2 two minor versions away from the headers it was
compiled with. Any gem that opens a system library linked to libxml2, and is
required before Nokogiri in the preload, would do the same.

When an error appears in one process type only, I would start by comparing what
each entrypoint requires before the app boots. And when a bump comes with
upgrade notes that carry a manual step, I would check that step against the
diff. How I keep a version change apart from the fixes around it is in [Rails
upgrade strategy: prepare, bump, then apply
defaults](/blog/rails-upgrade-prepare-bump-defaults/).
