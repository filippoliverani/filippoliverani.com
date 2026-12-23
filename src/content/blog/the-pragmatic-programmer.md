---
title: "Should you read The Pragmatic Programmer? Yes, at any level"
description: "Is The Pragmatic Programmer still worth reading? Yes, at any level. Three ideas from it that I still use at work: prove it, DRY knowledge, find bugs once."
pubDate: 2020-11-28
---

Only a few books in software development can stand the test of time.
["The Pragmatic Programmer: Your Journey to Mastery"][the-pragmatic-programmer]
by David Thomas and Andrew Hunt is one of them.

It's always hard to recommend a book, there are so many variables to consider,
but fortunately with some books you can't go wrong.

You've never read a technical book or you're just starting your career?\
You should read The Pragmatic Programmer.\
You're an avid reader and an experienced software developer?\
You should read The Pragmatic Programmer.

These are three things from the book that I still use at work.

## Don't assume it, prove it

When Elasticsearch refused a search on a large Rails app, the obvious suspect
was the size of the response. I wrote one check per hypothesis before choosing a
fix, and the obvious one was wrong. Without that habit I could have shipped a
reasonable fix for a problem we didn't have. The whole story is in
[The Elasticsearch 429 that was not about result size](/blog/elasticsearch-429-fuzzy-queries/).

## DRY is about knowledge, not about code

I think this is the most misread idea in the book. Two blocks that look the same
can stay two if they change for different reasons. One fact should have one
home, so our Postgres, Redis and Elasticsearch versions live in a single script,
and the development setup reads them from there.

## Find bugs once

When a person finds a bug, an automated check should find it the next time. I
now apply this to coding agents too. When an agent ignores a written rule, I try
to turn the rule into a script or a lint.

[the-pragmatic-programmer]: https://pragprog.com/titles/tpp20/the-pragmatic-programmer-20th-anniversary-edition/
