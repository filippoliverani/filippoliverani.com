---
title: "webpack build passed, but one chunk was invalid JavaScript"
description: "ChunkLoadError after a minor webpack bump: the build exited 0 and one lazy chunk did not parse. Name your minifier and run node --check on each built file."
pubDate: 2026-12-30
---

A webpack build that exits 0 can ship a chunk that is invalid JavaScript. I
found out after a dependency bot bumped webpack from 5.113.0 to 5.114.1. CI
built the assets without an error, and the storefront's browser console then
showed this:

```text
ChunkLoadError: Loading chunk <id> failed
```

The chunk held a browser monitoring SDK behind a lazy `import()`, and webpack's
new default minifier had written a statement in it that no engine parses. I now
name the minifier in the config and run `node --check` on every built file.

## The error reads like a network failure

Most of what you find for this error is about deploys: a cached page asks for a
chunk that the new release renamed. webpack raises the same error when the file
arrives and cannot run. A browser never runs a script with a syntax error, so
the chunk never registers and webpack rejects the `import()`.

One command settled it. In a local production-mode build of the main branch,
`node --check` rejected one lazy chunk with `SyntaxError: Unexpected token ')'`
and passed every other file. The chunk's id was the one in the console.

That left four suspects, and a build settled each one:

1. A stale webpack or babel-loader cache. With `cache: false` and no
   babel-loader, the chunk was still invalid.
2. A change in the SDK, or in Babel, which the same pull request bumped. The
   same SDK version built a valid chunk on webpack 5.113.0, and babel-loader
   excludes `node_modules`.
3. webpack's module concatenation writing the bad code before minification. With
   `minimize: false` the chunk was valid.
4. A new default minifier. On 5.114.1 the chunk was valid with terser set by
   hand and invalid with the default.

## webpack 5.114.0 changed the default minifier

Up to 5.113.0, webpack minified JavaScript with terser unless
`experiments.futureDefaults` was on. Since 5.114.0 the default is webpack's own
minifier, with or without that flag. These are the lines in
`lib/config/defaults.js`:

```js
// webpack 5.113.0, lines 2615 to 2617
const javascriptMinify = futureDefaults
  ? require("../javascript/jsMinify")
  : MinimizerPlugin.terserMinify;

// webpack 5.114.0, line 2646
const javascriptMinify = require("../javascript/jsMinify");
```

The [5.114.0 release
notes](https://github.com/webpack/webpack/releases/tag/v5.114.0) list it under
Minor Changes as "Minify JavaScript with webpack's own minifier,
`webpack.javascript.jsMinify`." That line does not call it a new default, and
the notes never mention terser.

The reproduction needs two public packages: webpack and
`@datadog/browser-rum-slim` 7.22.0, the SDK in that chunk. [A
script](https://gist.github.com/filippoliverani/b6dc9fea5024f9d491a88e4f7bfe8f4b)
bundles a one-line entry, `import('@datadog/browser-rum-slim')`, in production
mode with the cache off and no other setting, then runs `node --check` on each
emitted file. On 5.114.1 it prints:

```text
webpack 5.114.1 default: build succeeded
  973.chunk.js: does not parse, near: on(){e.notify(function(){let t=(),{height:e}=Qa();return{scrollH
  main.js: valid
```

The source of `let t=()` is `const scrollTop = getScrollY()` in the SDK. The
minifier's `inline` step dropped `getScrollY`, a function with one caller, and
printed nothing at the call site. With `inline: false` the chunk is valid. On a
development machine, the same script writes the broken chunk on 5.114.0, 5.114.1
and 5.114.2, and two valid files on 5.113.0 and on 5.114.3 to 5.114.5.

Every failing run reported a successful build. In the app, no test loaded the
chunk either: the unit tests import the sources, and the browser specs run with
monitoring switched off, so the code returns before the `import()`. The bug was
found by chance, during other testing. Another bump that passed the test suite
and broke one process is in [Gemfile order broke XPath: Nokogiri, libvips and a
preload](/blog/gemfile-order-broke-xpath/).

## The fix: name the minifier

I rejected two smaller fixes. Pinning webpack to 5.113.0 lasts until the bot's
next bump. Setting `inline: false` keeps a minifier that had already written one
wrong output, with one step switched off. That step ran over every bundle, and a
call site where it drops a function and the output still parses would change
behaviour with no error at all.

The change that was merged sets terser with `passes: 2`, the minifier and the
option that webpack 5.113.0 used by default:

```js
const MinimizerPlugin = require('minimizer-webpack-plugin');

module.exports = {
  optimization: {
    // Terser is set explicitly because the default minifier in webpack 5.114.1
    // and 5.114.2 writes invalid JavaScript in the monitoring SDK's chunk.
    // '...' keeps webpack's CSS minifier and goes last, so terser gets the
    // JavaScript.
    minimizer: [
      new MinimizerPlugin({
        minify: MinimizerPlugin.terserMinify,
        minimizerOptions: { compress: { passes: 2 } },
      }),
      '...',
    ],
  },
};
```

webpack already depends on `minimizer-webpack-plugin`, so the app only had to
list it in `devDependencies`. With this block, the reproduction on 5.114.1
builds two valid files.

My first version had neither the comment nor the `'...'`. A review pointed out
that `passes: 2` equals webpack's default, so the block looked redundant and
somebody could delete it. A colleague's review then found a bug: an
`optimization.minimizer` array replaces webpack's default list, and in the app
that list was also minifying the CSS. In a production-mode build with the cache
off on a development machine, the smallest stylesheet came out about 57% larger
without that list, and the bigger ones under 1% larger.

The string `'...'` in the array stands for the default list, and its position
matters. A comment in webpack's source says that whichever minimizer runs first
marks the asset as minimised and silently disables the other. With `'...'`
first, the reproduction writes the broken chunk again.

## The check: node --check on every built file

This is the whole script. It needs Node 22 or later, for `fs.globSync`:

```js
const { spawnSync } = require('child_process');
const { globSync } = require('fs');
const path = require('path');

const [directory] = process.argv.slice(2);

function parses(file) {
  const { error, status } = spawnSync(process.execPath, ['--check', file], {
    stdio: 'ignore',
  });
  if (error) throw error;

  return status === 0;
}

const files = globSync(path.join(directory, '**/*.js'));
if (files.length === 0) {
  throw new Error(`No JavaScript bundle found in ${directory}`);
}

const invalidFiles = files.filter((file) => !parses(file));
if (invalidFiles.length > 0) {
  const commands = invalidFiles.map((file) => `  node --check ${file}`);
  process.stderr.write(
    `Invalid JavaScript in built bundles, see the error with:\n${commands.join('\n')}\n`,
  );
  process.exitCode = 1;
}
```

On the reproduction's output folder it exits 1 and prints:

```text
Invalid JavaScript in built bundles, see the error with:
  node --check out/default/973.chunk.js
```

It prints the command because node prints the whole minified line before its
message. With stderr piped, that output stopped at 64 KB, before the
`SyntaxError` line. The script's spec has three cases: valid files pass with a
stylesheet beside them, every invalid file is named, and an empty folder fails,
so a moved output directory cannot pass on nothing.

In `package.json` the check is the `postbuild` script, which npm runs after
every successful `npm run build`, so each caller of the build gets it. Chaining
it to `build` with `&&` would break the callers that append
`-- --stats=errors-only`, because npm would hand that flag to the check.

## What I would do differently

The next patch release, 5.114.2, still failed the reproduction, and the one
after it did not. The app has since moved to a later 5.114 release, and the
terser entry is still in its config. I think it should stay, because a syntax
check cannot see a miscompile that still parses.

Two things are still open. The bug was found by chance, so I would add an alert
on monitoring sessions falling to zero, which needs nobody to open a console.
The monitoring import is also still awaited with no rescue. I would catch that
failure now that the build fails on an invalid chunk. Before the check existed,
a rescue would have hidden this error from the console too.
