---
title: "Every Solidus decorator loaded twice: load meets Zeitwerk"
description: "A Solidus tax extension registered a payment callback twice, because solidus_support loads decorator files that Zeitwerk also autoloads. Cause and fix."
pubDate: 2026-12-23
undated: true
order: 14
---

When a Solidus decorator is loaded twice, everything its `prepended` hook
registers is registered twice. I found this in a Solidus tax extension. Its
payment decorator adds a state machine callback that commits the tax
transaction with the tax provider when a payment completes. The callback was
registered twice, so each payment completion called the commit twice.

## What the loader does

The decorator has the usual shape:

```ruby
module TaxExtension
  module Spree
    module PaymentDecorator
      def self.prepended(base)
        base.state_machine.after_transition to: :completed, do: :commit_tax
      end

      ::Spree::Payment.prepend self
    end
  end
end
```

The extension's engine includes `SolidusSupport::EngineExtensions`, and that
module does two things with this file. It adds each folder under
`app/decorators` to the autoload paths, so Zeitwerk sets an autoload for
`TaxExtension::Spree::PaymentDecorator`. Then, in `to_prepare`, it calls `load`
on every file in there, because nothing references a decorator by name and it
would never run otherwise.

The two meet on the `module PaymentDecorator` line. `load` starts executing the
file, the `module` keyword looks the constant up, and the lookup hits the
pending autoload. Zeitwerk requires the same file, which runs the whole body.
Then the outer `load` carries on and runs the body again. I traced it in the
host app, and every decorator file ran twice at boot, with eager loading on and
off.

The engine also had a `to_prepare` glob of its own over the same folder. With
cached classes it calls `require` on files that are already loaded, which does
nothing. Without them it calls `load`, which is a third run.

## Why only some callbacks double

Prepending a module that is already prepended still fires `prepended`, so the
hook runs once per execution. What it registers decides whether you notice. The
extension's ActiveRecord callback stayed at one registration, and associations
and includes are idempotent. The state_machines gem keeps every callback it is
given, so the state machine callbacks on orders and payments were the ones that
doubled.

## The fix

I overrode the loader in the extension's engine, so that the autoloader is the
only thing that runs a decorator file:

```ruby
def self.load_solidus_decorators_from(path)
  path.glob('**/*.rb') do |decorator_path|
    Rails.autoloaders.main.cpath_expected_at(decorator_path).constantize
  end
end
```

`cpath_expected_at` returns the constant Zeitwerk expects at a path, and
`constantize` triggers the autoload. Each body now runs once per boot and once
per reload, and the engine's own glob is gone. The method arrived in zeitwerk
2.6.9, and every Rails from 7.0 to 8.1 accepts older versions, so the gemspec
requires `zeitwerk >= 2.6.9`. Without that line a host could boot into a
`NoMethodError`.

A guard inside each `prepended` hook was the alternative. With the loader fixed
a guard is dead code, so I left the hooks as they were. solidus_support also
brings Flickwerk, which resolves files under `app/patches` with the same
Zeitwerk call. Moving there would have renamed every decorator constant, and the
host app refers to one of them by name.

A spec now counts the registrations and expects one for each callback.
state_machines has no reader for a callback's methods, so it reads an instance
variable:

```ruby
def callback_count(klass, method)
  klass.state_machine.callbacks.values.flatten.count do |callback|
    callback.instance_variable_get(:@methods)&.include?(method)
  end
end
```

## Why nothing reported it

The extension is a fork. It still carried the CI configuration of the original
repository, and that CI never reported on the fork. When I ran the suite, 13% of
the examples failed. Most of them failed in the spec setup, and among the rest
were the examples that expected the payment and order callbacks to run once. So
a test for this bug existed and was red, and nobody was told. The same pull
request replaced the dead configuration with a GitHub Actions workflow.

I think any extension that keeps its decorators in `app/decorators` and
registers state machine callbacks in `prepended` is exposed to the same double
run, though this is the only one I have measured. The helper above also runs in
a Rails console, where a count above 1 means the file ran more than once. Load
order between gems can go wrong as quietly, and in one process type only, as in
[Gemfile order broke XPath: Nokogiri, libvips and a
preload](/blog/gemfile-order-broke-xpath/).
