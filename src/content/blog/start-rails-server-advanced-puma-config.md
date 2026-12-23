---
title: "Why bin/rails server ignores the binds in config/puma.rb"
description: "bin/rails server reads config/puma.rb, then drops its bind and ssl_bind lines when PORT, -p or -b is set. bin/dev sets PORT for you. How to keep the binds."
pubDate: 2020-11-29
---

When `bin/rails server` ignores part of your `config/puma.rb`, the part it
ignores is most likely the binds. A port or a host that comes from the command
line or the environment replaces every `bind`, `ssl_bind` and `port` line in the
file. Starting Puma with its own executable keeps them:

```shell
bundle exec puma
```

## What replaces the binds

I ran the same configuration file, with one `ssl_bind` line in it, on Rails
8.1.4.1 and Puma 8.2.1:

| Command | Listens on |
| ------- | ---------- |
| `bin/rails server` | the `ssl_bind` address |
| `bin/rails server -p 4000` | plain HTTP, port 4000 |
| `bin/rails server -b 127.0.0.1` | plain HTTP, port 3000 |
| `PORT=4000 bin/rails server` | plain HTTP, port 4000 |
| `PORT=4000 bundle exec puma` | the `ssl_bind` address |
| `bundle exec puma -p 4000` | plain HTTP, port 4000 |

Rails counts `PORT` and `BINDING` as options you typed, and options you typed
win over the file. Puma's own executable leaves `PORT` to your configuration
file, which can read it or not.

## bin/dev sets PORT for you

You can hit this without ever typing a port. The `bin/dev` script that
jsbundling-rails, cssbundling-rails and tailwindcss-rails install exports `PORT`
and starts foreman, which also gives each process a `PORT` of its own. A
`bin/rails server` line in `Procfile.dev` then loses its binds, and the fix is to
start Puma there:

```yaml
web: bundle exec puma
```

## What bin/rails server does apply

The rest of the file worked in both cases. Threads, workers, `preload_app!`, the
`before_fork` and `after_booted` hooks, the state file and the control app
behaved the same under `bin/rails server` and `bundle exec puma`.
[Puma's README](https://github.com/puma/puma#rails) still says that many options
are not available with `rails server` and recommends the executable. I would
follow it whenever the file has a `bind` or an `ssl_bind`, as in
[HTTPS in Rails local development with Puma and mkcert](/blog/ssl-rails-local-development-puma/).

To see which case you are in, read the `Listening on` lines that Puma prints at
boot. They show the addresses it uses, whatever the file says.
