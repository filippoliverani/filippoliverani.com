---
title: "Tab crashed in CI: flaky specs were an out-of-memory kill"
description: "Browser specs failing in CI with tab crashed look flaky. CI usage data showed Chrome was killed for memory, and every retry reused the same dead browser."
pubDate: 2026-12-23
undated: true
order: 15
---

Browser specs that fail in CI with
`Selenium::WebDriver::Error::WebDriverError: tab crashed` look flaky, and we
treated ours that way. A retry gem had gone in front of them as a quick patch,
to buy time for an investigation. When the failures spiked, I opened the CI
provider's usage export before any spec file. Chrome's renderer was being killed
for lack of memory, and after a crash no retry could pass.

## What the usage data showed

The job runs in one container that holds Rails and RSpec, an in-process Puma,
Postgres, Elasticsearch and headless Chrome. In the usage data, every run of the
browser-spec job that reached 95% of its memory failed, and no passing run went
above 70%. CPU sat at a median of 43%, so memory was the only constraint.

I would expect a timing flake to fail at any memory level. These runs failed
every time the container filled up, and the spec output said nothing about
memory.

## Why no retry passed

The retry gem reran the failed example in the same Capybara session, and that
session's browser was dead. Every retry failed within seconds with the same
error, and the dead browser could also fail the examples that followed on that
node.

The fix is to quit the session after a crash, so the next attempt boots a fresh
Chrome. It has to be `quit`, because `reset!` talks to the dead browser:

```ruby
BROWSER_DEAD = /tab crashed|invalid session id|chrome not reachable|browser has closed/i

RSpec.configure do |config|
  config.after(:each, :js, type: :system) do |example|
    next unless example.exception && BROWSER_DEAD.match?(example.exception.message)

    Capybara.using_driver(driver.name) { Capybara.current_session.quit }
  end
end
```

Two details took a second attempt. Quitting after every failure made things
worse, because a cold Chrome on each retry stopped the retries from rescuing the
specs that were flaky for ordinary reasons, so the hook matches dead-browser
errors only. The retry gem's own callback was the first home for it and never
fired: rspec-rails resets the sessions in an around hook, that call raises on a
dead browser, and the exception ended the retry loop before its first retry. The
first version had a spec built on doubles, which passed although the callback
never ran. The hook lives in `after(:each)` now, and a system spec that crashes
a real tab with `chrome://crash` checks that the retry and the next example get
a working browser. A check that passes without checking anything is also the
story of [The local gate is the completion criterion for coding
agents](/blog/the-local-gate-is-the-completion-criterion/).

## Right-sizing went both ways

Chrome got its memory from the neighbours first. I cut the Elasticsearch test
heap by a third, since test indices are tiny, and preloaded jemalloc in the CI
image. The usage data also pointed the other way: the build job's memory use at
the 95th percentile was 17% of its machine, so it moved to a smaller class at
half the credit rate.

The browser-spec job moved to a machine with a third more memory. The
`tab crashed` failures kept coming there until the hook above replaced the
callback that never fired. On that machine, failed and passing runs peaked at
about the same share of memory, so the usage data no longer told them apart. If
your browser specs fail in bursts, I would still set the failures against the
job's peak memory before reading a single spec.
