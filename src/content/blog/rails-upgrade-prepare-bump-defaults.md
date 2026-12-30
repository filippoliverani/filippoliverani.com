---
title: "Rails upgrade strategy: prepare, bump, then apply defaults"
description: "Fix deprecations on the old version, change the version alone, apply the new defaults last. What each Rails, Ruby and Solidus bump still broke on one app."
pubDate: 2026-12-23
undated: true
order: 10
---

My Rails upgrade strategy is to split each major version into three changes. The
first fixes deprecations and incompatibilities while the app still runs the old
version. The second changes the version and little else. The third applies the
new defaults. The app behind this post runs on Solidus and started from Rails
6.1, Ruby 3.0 and Solidus 3.4, and its pull requests record what each step held
and what each bump still broke.

## Prepare on the old version

The prepare change holds everything the new version needs and the old one
already accepts. For Rails 7.0 that was autoloading. Rails 7 wants reloadable
constants that an initializer uses wrapped in a `to_prepare` block, and
autoload-once constants loaded by their own autoloader, so I moved the
reloadable classes out of `app/lib` and fixed the initializers. That change
touched more than four times as many files as the bump that followed, and it
left the Gemfile and the lockfile alone.

For Rails 7.1 the list was longer and each item was small: explicit coders for
serialized attributes, touch loops between associations, read-only attributes
that the code tried to update, controller callbacks declared for actions that
didn't exist. Each fix is its own commit.

I think this is the step that carries the risk away from the bump. Every fix
ships on the version production already runs, so a mistake in one of them is an
ordinary bug, and the version change is not a suspect.

## The bump alone

The bump is the version change, the files that `bin/rails app:update`
regenerates, and the fixes that can't exist on the old version. A script keeps
the first two mechanical:

```sh
#!/bin/bash
set -e

bundle update activemodel actionmailer actiontext actionview activejob \
  activerecord activestorage railties rake

npm install @rails/actiontext@latest
npm install @rails/request.js@latest
npm install trix@latest

bin/rails app:update
```

For Rails 7.0, about nine tenths of the bump's diff was generated: the lockfile,
the schema dump and `new_framework_defaults_7_0.rb`. `load_defaults` stayed at
6.1, and the hand-written rest fixed logger initialisation, the use of
`ActiveStorage::Current`, one model's ActiveRecord mapping and lookaheads in
route regexes.

A prepare step doesn't empty the bump. This is what the bumps still broke,
according to the pull requests:

- Rails 7.1: `Enumerable#sum` uses Ruby's implementation and needs an initial
  value for non-numeric elements. The prepare change had fixed some calls, and
  the bump fixed the remaining ones in the view components.
- Rails 7.2: Active Job is stricter when it deserializes arguments, and an
  `after_commit` callback was enqueuing a job for a record that had just been
  destroyed.
- A later Rails: a Solidus extension passed deprecated arguments to the routes
  DSL, Active Job's `ObjectSerializer` no longer supplies `klass`, and
  `ActionMailer::Base.mail` in the specs became `Mail.new`.
- Ruby 3.3: it rejected the anonymous block forwarding we used, so RuboCop now
  enforces the explicit `&block` style.
- A later Solidus: upstream renamed the line a Deface override was anchored on,
  and a section of an admin page disappeared without any error.
- Another dependency bump: one auto-required gem broke the workers and nothing
  else, which I traced in
  [Gemfile order broke XPath: Nokogiri, libvips and a preload](/blog/gemfile-order-broke-xpath/).

I didn't hold the shape every time. Rails 7.2 arrived on a dependency bot's pull
request, and I pushed the `after_commit` fix and the RuboCop settings for the
new deprecations onto its branch. Rails 8.0 was a colleague's single pull
request, bump and defaults together. The Rails bump after it was a single one of
mine, after the extension fix had gone into the extension's own repository. Ruby
has no defaults to apply, and two of its bumps changed no file under `app/`.

## Small enough to revert

The Solidus 4.2 bump is the one that came back. After it was merged, the stock
search in the admin stopped working, and a colleague reverted the pull request.
I merged it again with one more commit, a fix for the upstream bug behind the
search. A revert removes the version change and whatever travels with it, so I
want as little as possible to travel with it.

## Apply the defaults last

For Rails 7.0 the third change set `load_defaults` to 7.0 and deleted the
generated file. Two settings stayed away from the defaults, each for a reason
written in the description. `active_storage.variant_processor` stayed on
`:mini_magick`, the Solidus default at the time. The cookies serializer was
`:hybrid`, with a cookie rotator, so that cookies encrypted before the upgrade
stayed readable.

For Rails 7.1 the defaults travelled with the bump as their own commit, and the
third pull request cleared the deprecation warnings of the new version:
Redis pool settings nested under `pool:`, `Rails.application.secrets`,
`alias_attribute` on things that aren't attributes. The Solidus 3.4 to 4.1
upgrade has the same order inside one pull request, with the fixes first, then
the bump, then a commit that enables the new Solidus defaults.

## Services follow production

Postgres, Redis and Elasticsearch move the other way round: development and CI
follow the versions production runs. For a while that meant commits whose
message ends in "to match prod", or the Elasticsearch gem going from 7.17 to
8.13 because the servers were already there.

Now one script holds the three versions, and the Compose files, the install
scripts and the Rake tasks read it. The CI configuration can't read a file when
it is compiled, so it keeps literal values, and an early build step fails when
they drift from the script.

If you take one of the three steps from this, I would take the first. It needs
no version change, it can merge before the upgrade has a branch, and every fix
in it is one fewer in the bump.
