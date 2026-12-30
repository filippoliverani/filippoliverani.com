---
title: "A lint that reads the diff: catching stale Rails caches"
description: "Change the code inside a cached block, forget the cache key, and Rails serves the old output. A RuboCop cop that reads the git diff can catch that in CI."
pubDate: 2026-12-23
undated: true
order: 16
---

A stale fragment cache starts with a small edit: you change the code inside a
cached block, the key stays the same, and Rails serves the old output until the
entry expires. To catch that, I added a version to the app's cache keys, and a
RuboCop cop that reads the diff against the main branch and fails when a cached
block changed and its version did not.

## What Rails covers on its own

For templates, Rails changes the key on its own. A fragment's key carries a
digest of the template, so an edit to the markup misses the old entries. The
digest stops at the template: a block of Ruby cached with `Rails.cache.fetch` in
a service can change completely under the same key.

## A version in the key

The app's cache helpers take a `version` option and add it to the key. A new
version leaves the old entries to expire, and nothing is deleted.

```ruby
def fetch_cached(key, version: nil, **options, &block)
  Rails.cache.fetch([*key, version].compact, **options, &block)
end

fetch_cached(['specs', product], version: 'v3') do
  build_specs(product)
end
```

A version only helps when somebody remembers to bump it. That is the part I
wanted a machine to hold.

## The cop

RuboCop gives a cop the syntax tree of one file. The question here is about what
changed, so the cop asks git: for each call to a cache helper, it takes the line
range of the block and the lines this branch changed in the file. A changed line
inside the block with an unchanged `version:` line is an offence.

```ruby
class CacheVersion < RuboCop::Cop::Base
  MSG = 'This cached block changed and its `version:` did not.'
  CACHE_METHODS = %i[cache cache_if cache_unless fetch_cached].freeze
  HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/

  def on_send(node)
    return unless CACHE_METHODS.include?(node.method_name)

    body = node.block_node&.body
    return unless body && changed?(body.first_line..body.last_line)
    return if changed_lines.include?(version_line(node))

    add_offense(node)
  end

  private

  def changed?(lines)
    changed_lines.any? { |line| lines.cover?(line) }
  end

  def version_line(node)
    options = node.last_argument
    return unless options&.hash_type?

    options.pairs.find { |pair| pair.key.value == :version }&.first_line
  end

  def changed_lines
    @changed_lines ||= diff.scan(HUNK).flat_map do |start, count|
      Array.new((count || 1).to_i) { |offset| start.to_i + offset }
    end
  end

  def diff
    file = processed_source.file_path
    IO.popen(['git', 'diff', 'origin/main', '-U0', '--', file], &:read)
  end
end
```

With `-U0` the diff has no context lines, so each hunk header names exactly the
lines that changed. RuboCop builds a new cop instance for each file, so the
memoised set costs one `git diff` per file.

## The two times it checked nothing

My first version read only the first line of each hunk, so a change further down
a longer hunk passed. A colleague fixed it by reading the line count in the hunk
header. Later a lint clean-up of mine rewrote the range check as
`Range#intersect?`, a method `Range` does not have. The cop raised on every
cached block, a cop that raises reports no offence, and changes went through
until a colleague bumped a version by hand and got a crash where a check should
have been.

The cop had no spec of its own. I think one example that seeds a changed block
and expects the offence would have gone red on the clean-up that broke it. I met
the same silent pass in a CI gate, and described it in [The local gate is the
completion criterion for coding
agents](/blog/the-local-gate-is-the-completion-criterion/). The cop is still
enabled, and the app's caching notes tell people and agents to bump `version:`
when the body of a block changes.

## What it cannot see

The cop sees the lines inside the block and nothing they call. If the block
calls a method and that method changes, the diff touches no line in the block
and the cop stays quiet. A hunk that only deletes lines names no line in the new
file, so a block that lost a line passes too. I would treat it as a reminder for
the obvious case. The mechanism carries further, I think: a rule about what a
branch changed fits in a cop once the cop reads `git diff -U0`.
