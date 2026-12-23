---
title: "The local gate is the completion criterion for coding agents"
description: "A coding agent is done when one local command passes the checks CI runs. Mine passed green twice while checking nothing, and this is how I hardened it."
pubDate: 2026-12-23
---

A coding agent needs a definition of done that it can run. On a large Rails
commerce app I work on, an agent's task is done when `bin/ci --changed` has
passed: one local command, which runs the checks CI runs on the files the task
touched. Engineers on the team and their agents use it before each commit.

Most of what I learned came after the first version worked. The gate is code
like any other, and twice it passed green while checking nothing.

## One command, the commands CI runs

Each static step of the gate is the exact command a CI job runs: the lint task,
the autoload check, the security scanners, the migration check. Every flag has
one home that way. CI does not call the script itself, because it fans the work
out across parallel jobs with their own caches and splits the specs between
nodes.

With `--changed`, the gate takes the files that differ from the main branch,
uncommitted and untracked ones included, and runs the checks and the specs that
cover them. It has to be quick enough to run on every task, so the static checks
run concurrently, which took them to about a quarter of the wall time.

## Coverage for the lines that changed

A coverage percentage says nothing about the lines a change added. The gate uses
`undercover`, which compares the diff with the coverage report of the spec run
and fails when an added line inside a method, class or block was never
executed.

Agents write both the code and the specs, so a spec that passes proves nothing
until something shows it would fail. A second step reverts each hunk of the diff
in turn, or in a new file replaces each method with one that returns `nil`, and
reruns the specs that reach those lines: a mutant that survives is a change no
spec noticed. That step only advises, because a pure refactor behaves the same
when reverted, and a hard failure there forced tautological specs or an override
of the gate.

## Lint thresholds for how agents write

I set the lint thresholds for the code agents produce. `Metrics/AbcSize`
under-scores methods with many branches and few calls, and agents write exactly
those, so I reversed an earlier decision and enabled the cyclomatic and
perceived complexity cops at 10. The agent now fixes such a method before I
review it.

Method length is capped at 20 lines, with a multi-line array, hash, heredoc or
method call counted as one. A long literal is data, and the cap exists to make
agents extract methods. Counted line by line, RuboCop's default of 10 put five
times as many existing methods over the limit as 20 did, so I started at 20 and
listed the existing offenders in a todo file.

## The two times the gate lied

The first time was a typo. `bin/ci --chnaged` passed green. An unknown flag or a
path that does not exist now aborts the run, and the rule I took from it is that
a gate must never exit 0 on an argument it did not understand.

The second time lasted days. The mutation step started as a rake task, and rake
boots the app in the development environment. The spec processes it spawned
inherited that environment and its dotenv values, so the unmutated baseline run
failed. The step is built to stand aside when the baseline is red, since every
mutant would then look killed: it printed a note and exited 0. All that time the
gate was green with a step that ran no mutant. The step now starts from a script
that does not boot the app, and its children get the shell's environment.

The rule from that one is that a skipped step is not a pass. When the gate exits
0 in an unattended run, my build procedure searches its log for "nothing to
check" and "skip", and every line it finds goes into the pull request
description.

The repository's instructions for agents now carry a line for the whole class: a
new gate step ships with an example that seeds an offence and expects it
reported, and it fails when the check itself errors. It is the rule from another
post, that
[a check has to catch its own mistake](/blog/a-rule-in-a-prompt-is-a-request/),
applied to the gate itself.

## Two gates I built and removed

The first was a spec freeze. Once I had approved the failing specs for a task,
it stored a hash of the spec directory, and the gate failed if the hash changed.
I built it, saw it go red, and removed it the same day as too hard a freeze. The
approval is now a line in the run's ledger, and the implementing agent is told
to make the specs pass without changing their intent.

The second was a check that the RuboCop todo file only shrinks, and it never
reached a commit. It failed when the list of excluded offenders grew. Then I
looked at the history: the todo file had not changed since it was created, and
the exclusions that keep growing are the per-file ones in the main
configuration, which had nearly doubled over a much longer stretch. A count on
the todo file would have guarded the file that never moves and pushed new debt
into the configuration and inline disables.

## A test database per worktree

Several agents on one machine each work in their own git worktree, and with one
configuration they would share one set of test databases. The names of the test
database and the search index are now derived from the checkout: in a linked
worktree `.git` is a file, and a digest of the worktree's name and of the
clone's path becomes a suffix. I rejected a setting in an env file, because the
tool that creates worktrees copies env files into each one and an agent isolated
in a worktree runs no setup step, so a configured value gets cloned where a
derived one cannot drift.

## Where I would start

If you are building a gate like this, I would put the two rules in before the
first check: abort on any argument the script does not understand, and print
what each step skipped. They cost a few lines, and without them I could not tell
a green run from a run that did nothing.
