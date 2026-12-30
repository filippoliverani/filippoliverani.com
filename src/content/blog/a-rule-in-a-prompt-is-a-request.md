---
title: "When a coding agent ignores a rule, stop rewording the rule"
description: "A rule in a prompt is a request, a script is a wall. The six-tier ladder I use to move a rule out of the prompt, and the probes that show if a fix held."
pubDate: 2026-12-23
undated: true
order: 4
---

When a coding agent ignores a rule, I no longer reword the rule. A rule in a
prompt is a request, and the model grants it most of the time, not every time.
A script is a wall. What I do now is move the lesson one step toward something
that holds without the model's cooperation: I delete the rule, or I turn it into
a wrapper, a hook or a check.

Rewording is the tempting fix: the agent chains `rm` into a compound command
again, so the line in the instructions file gets bolder, longer and more
specific. I keep the alternatives in a ladder, and every friction point I find
in a past session gets sorted onto it once.

## A ladder for the rules an agent ignores

The ladder has six tiers. I walk it from the top and stop at the first tier that
holds, because tiers 0 to 3 fire whether the model cooperates or not, and tiers
4 and 5 depend on it.

| Tier | Remedy | Holds when |
| ---- | ------ | ---------- |
| 0 | Delete the instruction | It never changed a decision, or it conflicts with another layer |
| 1 | Environment: a wrapper, an alias, a default flag, a read-only CLI | The right action was longer than the wrong one, or a fact was out of reach |
| 2 | Guardrail: a permission rule, a hook, a lint cop, a CI check | The violation is mechanical, a fixed pattern in a command or a file |
| 3 | Verification step: a command with its pass signal | A step was skipped or declared done early |
| 4 | Context: one to three lines in the instructions file | The environment can't answer it, like the reason behind a choice |
| 5 | Skill prose: a rule in the procedure that reads the situation | It is a judgement call, such as naming or design |

The sorting question is whether the finding can be stated as a predicate over a
file, a command or its output. When it can, it becomes code in tiers 1 to 3, and
any prose about it shrinks to a pointer. When it can't, it is a judgement call
and lives in tiers 4 and 5.

Two rules keep me honest. One finding gets one tier, with a line saying why the
tiers above it can't hold it. And a rule that existed and was ignored moves up
the table, it is never reworded.

## The fix I had to delete

One of my fixes sat at tier 4 and changed nothing, and what replaced it was a
deletion, tier 0. I had a hook that rewrote common shell commands into a wrapper
that trims their output. The sessions it ran in used a mode where an automated
check reviews each command first, and a call whose input a hook changes after
that review can be denied. The first attempt at `ls` or `cat` was rejected, and
the agent had to send the command again.

I counted 5 of those rejections in one session and did the cheap thing: a line
in my tooling notes explaining the behaviour. That is tier 4. At the next
retrospective I measured again and found 112 rejections in 44 sessions. The line
was in place the whole time and had changed nothing.

The escalation I had planned was a smarter hook that skips the rewrite in that
mode. Then I checked the sessions I had counted, and each of them used that mode,
so the smart branch would have been dead code. The fix was tier 0: I deleted the
hook and the lines about it. The wrapper saved tokens on paper, and each
rejected call cost a round trip.

## Measure recurrence, don't recall it

I know whether a fix held because its decision is recorded with a probe, a
command that detects the problem in later transcripts. The 112 came from a
probe. Every decision I take in a retrospective goes into a register as one
line, whether I accepted the fix, rejected it or parked it, with its probe:

```text
- YYYY-MM-DD · hook rewrites ls/cat after the review, 5 times in one session
  · accepted · tier 4 · probe: `rg -c "a hook changed this call's input" "$EXTRACT"`
```

The next retrospective starts by running every probe over the new transcripts,
before I read anything. A hit on an accepted fix means the fix sat at the wrong
tier. A hit on a rejected idea reopens it. I had once rejected a hook for those
`rm` denials because "the rules exist and are clear", and I wrote next to the
probe that a hit would mean the rule needs a hook, not more text. A later
retrospective counted 14 more denials, the entry was reopened, and the hook now
covers them.

The register also stops ideas from coming back. Without it, the same proposal
comes back a few weeks later and nobody remembers why it lost.

## A check has to catch its own mistake

A guardrail or a verification step comes with proof: I run it against the real
past instance, the command or the file from the session where things went wrong,
and it has to fail there. A check never seen to catch the mistake that motivated
it is unproven.

The checks break too. The `rm` hook denied a harmless search whose pattern
happened to contain `|rm -r`, so I narrowed what it matches, and proved the
change on both the search that should pass and a real `rm -rf src && mkdir src`
that should not. The probe runner itself died on a register line that mentioned
two tiers, and only 4 of 10 probes had been running. A probe that errors is a
probe to repair, never a fix that held. A gate of mine also passed green twice
while checking nothing, which I described in
[The local gate is the completion criterion for coding agents](/blog/the-local-gate-is-the-completion-criterion/).

## Make the wall say where the door is

A plain deny rule tells the agent that the command "has been denied" and nothing
else, and the agent then tries variants of the same command. So my hooks spell
the fix out in the rejection:

```text
rm -r is denied by policy: scratch files and dirs go through
safe-rm <path>, any other path: tell the user the exact command to run
```

That is the general shape I aim for. A fix should be the obvious path, a
wrapper, a default or a template, and a warning about the wrong path is the
weakest version of it. When a proposal reads "don't do X", I push it back up the
table until it reads "X is done by Y".

## What stays in prose

Plenty stays in prose. The reason behind a choice, a convention that no config
file records, how to name things: no script can hold those, and they belong in a
few lines of context or in the procedure that needs them. I ask for the same
pattern in two independent sessions before I add prose, since every session pays
to load it. Code tiers can land on a single instance, because the only cost to
weigh there is a false positive.

If you take one thing from this, I think it should be the first row of the
table. Before you write a rule down, check whether you can delete something
instead.
