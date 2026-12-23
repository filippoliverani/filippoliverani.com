---
title: "HTTPS in Rails local development with Puma and mkcert"
description: "Run your Rails development server on HTTPS with Puma's ssl_bind and a mkcert certificate, then trust the same local CA on your other development machines."
pubDate: 2020-12-08
---

Having a Rails local development environment with SSL/HTTPS support can be very
handy. You can work with payment platform APIs, like Stripe or Apple Pay,
without having to resort to tools like ngrok, and you can increase
[development/production parity](https://12factor.net/dev-prod-parity).

## Puma configuration

You can configure Puma to use SSL only in the development environment with a
`config/puma.rb` file like this:

```ruby
max_threads_count = ENV.fetch('RAILS_MAX_THREADS', 5)
min_threads_count = ENV.fetch('RAILS_MIN_THREADS') { max_threads_count }
threads min_threads_count, max_threads_count

rails_env = ENV.fetch('RAILS_ENV', 'development')
rails_port = ENV.fetch('PORT', 3000)
environment rails_env
pidfile ENV.fetch('PIDFILE', 'tmp/pids/server.pid')

if rails_env == 'development'
  ssl_bind(
    '0.0.0.0',
    rails_port,
    key: ENV.fetch('SSL_KEY_FILE', 'config/certs/localhost-key.pem'),
    cert: ENV.fetch('SSL_CERT_FILE', 'config/certs/localhost.pem'),
    verify_mode: 'none'
  )
else
  port rails_port
end

plugin :tmp_restart
```

`0.0.0.0` makes Puma listen on every network interface, so on a shared network
other machines can reach your development server. If you only open the app from
your own machine, bind `127.0.0.1` instead.

Start the server with `bundle exec puma`. With `bin/rails server`, a `PORT`
variable or a `-p` flag replaces the `ssl_bind` line and you get plain HTTP, and
`bin/dev` often sets `PORT` for you. The details are in
[Why bin/rails server ignores the binds in config/puma.rb](/blog/start-rails-server-advanced-puma-config/).

## SSL certificates

To easily generate a locally trusted development SSL certificate for your Rails
application, you can use [mkcert](https://github.com/FiloSottile/mkcert).

Create and install a local certificate authority (CA):

```bash
mkcert -install
```

Create the corresponding certificate and key files in the `config/certs`
directory:

```bash
mkdir -p config/certs
mkcert -cert-file config/certs/localhost.pem -key-file config/certs/localhost-key.pem localhost
```

If you are the only one who uses the two files, add them to `.gitignore`. Then
start Puma and check that the certificate is accepted:

```bash
curl --cacert "$(mkcert -CAROOT)/rootCA.pem" -I https://localhost:3000
```

An error like "wrong version number" means that the port is serving plain HTTP
and the `ssl_bind` line was not used.

## The same CA on another machine

You can use mkcert to install the same development CA you've created on any
other development box. That machine also needs a copy of `localhost.pem` and
`localhost-key.pem`, because without the CA's own key it can't issue a
certificate of its own.

Copy the CA certificate to your application. Copy only `rootCA.pem`, the
`rootCA-key.pem` file next to it must never leave your machine:

```bash
cp "$(mkcert -CAROOT)/rootCA.pem" config/certs
```

Install the same CA on another machine (you can add this step to your
`bin/setup` script):

```bash
CAROOT=config/certs mkcert -install
```
