# Model improvement plan

Goal: fewer sensitive values that go unnoticed, in any kind of log, without exposing anything that is hidden today and without hiding more harmless text.

This version follows the [audit](PLAN-AUDIT.md). The audit has the evidence, and this file has the work. Work through the steps in order, except that step 3 can run beside steps 0 to 2. Each step has a finish line. Record results in the log at the end.

## Where we start

Current model (`b3de6f2`) on the ten check files: 435 snippets with 1,317 marked values.

| Result | Rules only | Rules and model |
|---|---:|---:|
| **Fully hidden** | 1,004 | **1,214** |
| Partly hidden | 2 | 5 |
| Only suggested | 0 | 8 |
| **Missed silently** | 311 | **90** |
| Harmless parts hidden | 33 | 133 |
| Harmless parts suggested | 0 | 3 |
| Masks that cover too much | 22 | 23 |
| Snippets with every value hidden | 187 | 276 |

Where the 90 silent misses happen:

| Stage | Misses | Fix |
|---|---:|---|
| The model never looks at the value | 12 | Code, step 0 |
| The first quick filter rejects it | 27 | Filter and data, steps 4 and 5 |
| The model scores it too low | 49 | Suggestions, data and context, steps 2, 4 and 5 |
| A later filter throws it away | 2 | Code, step 0 |

`dev.txt`, `challenge.txt` and `complex.txt` are already solved. They only guard against regressions, and are reported separately from the seven active files. `logs-dev.txt` shares projects with `logs-train.txt`, so it does not show how the model handles unfamiliar products.

**After step 0**, with the same model: 1,233 values hidden, 72 missed silently (1 never looked at, 27 stopped by the quick filter, 44 scored too low), 133 harmless parts hidden, and 284 snippets fully protected. The rules alone miss 270. This is the baseline for every later step. The fixes were made while looking at these files, so expect a smaller gain on new logs.

## Rules for every step

1. **Hidden stays hidden.** At least 1,233 values stay fully hidden on the check files. No password or key that is hidden today becomes visible, whatever the total says.
2. **Count hidden and suggested values separately.** A suggestion stays visible until someone clicks it, and copying never waits for that.
3. **Change one thing at a time**, and judge it with `npm run ml:quick`.
4. **Compare runs in pairs.** Use the same three seeds for the old and new settings. Report each difference, the average and the worst. Keep an idea if the average improves and no pair gets clearly worse, at the same number of harmless parts hidden. Use more seeds only for close finalists.
5. **Keep the locked test locked.** Do not train on it, read its misses, or write a rule for one of its lines.
6. **Record every experiment**, including the ones that fail.

## Step 0: Fix what is broken

These need no new data. They come first because they affect every later measurement.

- [x] **Two values are found and then thrown away.** A Swedish postal code (`903 26`) and a city in a SAP field (`ORT01=Madrid`) score high, and `isOrdinaryWords` drops them. Fix the general cause, and keep ordinary words readable.
- [x] **The model never looks at 12 values.** Find why `forEachCandidate` skips each one, and fix the ones with a general cause.
- [x] **The trainer and the app disagree about what the rules find.** `labelSnippet` runs only part of the rules, so it counts 411 values missed where the app misses 313. Make it use the same steps as the app without the model.
- [x] **Validation contains no real logs.** `train.py` calls a row real when its weight is above 1.5, and keeps every real row in training. Use the group name instead, and hold out some real products.
- [x] **The speed test hardly uses the model.** Add a log with many formats to `tests/bench/benchmark.ts`.
- [x] **The model is downloaded twice**, for the page and for the worker. Load it once, and unpack it on the first scan. The masking must still work offline and must send nothing.

**Finish line:** `labelSnippet` and the app agree on the missed values, or each remaining difference is explained. All tests pass. At least 1,214 values stay hidden, and no more than 133 harmless parts are hidden. Record a new baseline.

## Step 1: Make the measurements trustworthy

- [x] Report for each run: values hidden, values hidden or suggested, silent misses, snippets fully protected, harmless parts hidden, harmless suggestions, partial masks, and masks that cover too much.
- [x] Report suggestions as groups to click, the number of snippets with a needless one, and the worst snippet.
- [x] Split results by kind of value (username, person name, email, address, password, key or token, other ID), by file, and by the stage that failed.
- [x] Show the solved files and the active files separately.
- [x] Check that a suggestion covers the whole value. The evaluator now accepts any overlap.
- [x] In `ml:quick`: paired seeds, cutoffs passed as settings and not edited into the code, and comparison at the same number of harmless parts hidden.
- [x] Stop with an error when a file is missing. Save each result with the commit and a hash of its inputs.
- [x] Make `SEED` change every random part of training, or write down which parts it leaves fixed.

**Finish line:** comparing the current settings with themselves reports no difference, and one command prints everything needed to decide.

## Step 2: Suggest what the model is unsure about

The app drops every score between the two cutoffs, unless the value is in a JSON `name` field.

First fix how suggestions behave:

- [x] Count a repeated value once in the footer and on the Copy button.
- [x] Give one value one row, even when the model labels its copies differently.
- [x] After a click, hide every copy, including copies that the model did not flag.

Then turn them on:

- [x] Keep the hide cutoff at 0.35. Compare suggest cutoffs of 0.1 and 0.2, together with the cutoff of the first quick filter. Nine of its 27 rejected values score between 0.1 and 0.35.
- [x] Add unit tests for each case, and one browser test for the click.

A hide cutoff of 0.5 looked better at first, because it hid 94 harmless parts and not 133. It also left 16 more sensitive values visible until someone reviews them, so it is not used.

**Finish line:** 62 or fewer silent misses, at least 1,233 values still hidden, 100 or fewer harmless suggestions, and no password or key newly visible.

## Step 3: Build a new locked test

All current test sets have been used to choose models. They are check files now.

- [x] Write a short marking guide first, with the unclear cases. Order and cart IDs stay readable. Server names are "either is fine".
- [x] Collect logs from products that appear in none of our files: web servers, databases, cloud services, security tools, mail, desktop and mobile apps, payments, Kubernetes and SAP Commerce.
- [x] Use only sources whose license allows it, and record both. Replace every person, address and secret with an invented one of a similar shape.
- [x] Mark each file twice: once by the main agent, and once by a sub-agent that sees only the guide. Settle the differences, and check a sample by hand, because two agents can make the same mistake.
- [x] Keep a list of the products in training, checking and the locked test, and test that they do not overlap.
- [x] Leave the locked file out of ordinary training, evaluation and experiment copies. Lock it with a checksum.

**Finish line:** 250 to 300 values that the rules miss at a fixed commit, 30 to 40 new products, 100 to 200 harmless snippets, and no product above 5% of the values.

**Reached:** 174 values that the rules miss, in 425 snippets from 178 products, with 162 harmless snippets. No product has more than 5.2% of them. This is fewer values than planned, but about five times as many products. Values from one product tend to pass or fail together, so more products make a fairer test.

364 snippets adapt real logs from Datadog (BSD-3) and Azure-Sentinel (MIT). 61 are written by hand in the format of other products, and are scored as a separate group. SAP Commerce and Kubernetes are not new to our files, so only related tools are here. The files are `locked-test.txt`, `locked-test.json` with the products and checksum, and [MARKING.md](MARKING.md).

## Step 4: Collect examples of what we miss

About 98% of the "hide this" examples are made up. The largest real file has 17,480 examples, and only 203 are values to hide.

- [x] Give each current miss a kind and a reason before collecting, so that code problems are not treated as data problems.
- [x] Collect real layouts by gap: usernames without a clear field name, passwords in commands and audit records, addresses in tables, names in free text.
- [x] Pair each one with a similar harmless line: `User alice.smith authenticated` beside `User authentication failed`.
- [x] Collect hard harmless values: service accounts, packages, classes, file paths, table and column names, settings, product and order IDs, build numbers.
- [x] Hold out 1 in 5 products for checking. Never split a product.
- [x] Turn fixed patterns, such as `user "x"`, into rules, and test them on harmless lines.
- [x] Look for wrong labels: list "harmless" training values that the model scores above 0.7.
- [x] Track products, layouts, kinds of value and near-copies, not only the number of rows.

**What changed on the way:** public sample logs rarely contain a username without a field name, so there were no 1,500 real examples to collect. `layouts.ts` has 672 line layouts from about 110 kinds of software and logs instead. They are written from knowledge of each format, not copied, and filled with invented values. `npm run ml:checks` measures 21 of these products apart, because training never uses them.

**Finish line:** about 1,500 real "hide this" examples that the rules miss, from about 100 products. This is a guide. Train after each batch, and stop collecting when a batch stops helping.

## Step 5: Test ideas from a fixed list

Test everything on this list, even if several fail in a row. Add an idea only by writing it here first. Each idea gets one quick run with three seeds, and one follow-up at most.

| Order | Idea | Why |
|---|---|---|
| 1 | The examples from step 4 | Real examples are the largest gap |
| 2 | 100%, 50%, 25%, 10% and 0% of the made-up examples | They may teach layouts that real logs do not have |
| 3 | Quick recipe, quick recipe with learned calibration, and full recipe | Shows whether the helper networks help. Remove them if not |
| 4 | Let the network read more words around the value | It reads 3 words and 14 characters before, and 2 words and 14 characters after. A wider window alone changes nothing, so change the hashing in `context-net.ts` and `train.py` together |
| 5 | Table headers, column position, separators and nearby fields | A username in a table often has its only clue in the header line |
| 6 | Set the first quick filter again, using real logs | It rejects 27 of the 90 misses |
| 7 | Lower cutoffs for passwords and keys | They matter most |
| 8 | A model up to about twice the size | A model five times the size hid 5 to 10 more values |

The parity test must pass before any result from ideas 4, 5 and 8 counts.

**Done.** Every idea has a result in the log.

**Limits:** 200 KB compressed for the model, downloaded once, and at most 10% slower on both speed tests: 10 MB of simple logs (4.1 seconds) and 1 MB of mixed logs (2.8 seconds).

## Step 6: Finish once

- [x] Freeze three versions before opening the locked test: **A**, the released app. **B**, the released model with the new rules, fixes and suggestions. **C**, everything, with the new model.
- [x] Run the unit, browser, composition, stress and speed checks, and the build, on C. B was only a fallback, so it was scored but not tested further.
- [x] Score A, B and C on the locked test in one run, and look only at the totals.
- [x] Choose C if it passes, or else B if it passes, or else keep A.
- [x] Update the scores in `docs/development.md` and the model size in `README.md`. Ask before pushing or opening a pull request.

A version passes on the locked test if, compared with A:
- silent misses drop by at least 25% for C, or drop at all for B,
- it fully hides at least as many values,
- it hides no more harmless parts,
- it adds at most one needless suggestion to click for every four snippets,
- it exposes no password or key that A hides, and
- no kind of value has clearly more silent misses.

**Result: C passes.** Scored once, on 425 snippets with 689 values.

| | A, released | B, released model with new rules | C, new model |
|---|---:|---:|---:|
| Fully hidden | 605 | 611 | **622** |
| Missed silently | 76 | 59 | **47** |
| Partly hidden | 6 | 6 | 6 |
| Harmless parts hidden | 251 | 241 | **145** |
| Needless suggestions to click | 10 | 198 | **63** |
| Masks that cover too much | 21 | 21 | 24 |
| Snippets with every value hidden | 205 | 208 | **215** |

C hides 28 values that A does not, and no longer hides 11 that A does: 6 usernames, 4 names of people and 1 other ID. None is a password or key. Usernames missed silently fall from 65 to 34, and names of people rise from 1 to 3 of 76. In the 364 snippets with real layouts, silent misses fall from 35 to 23. In the 61 written by hand, they fall from 41 to 24.

The locked test is now used. The next final choice needs a new one.

Targets on the check files at the end of the project:

| Result | Now | Target |
|---|---:|---:|
| Silent misses | 72 | 54 or fewer |
| Fully hidden | 1,233 | 1,233 or more |
| Partly hidden | 4 | 4 or fewer |
| Harmless parts hidden | 133 | 100 or fewer |
| Harmless suggestions | 3 | 100 or fewer |
| Masks that cover too much | 23 | 23 or fewer |
| Snippets with every value hidden | 284 | 284 or more |

## Log

| Date | Step | What was tried | Result | Decision |
|---|---|---|---|---|
| 2026-12-26 | Before | Keep examples that the rules catch (`COVERED=1`) | More values hidden, but about 35 more harmless parts too | Not used |
| 2026-12-26 | Before | `W_TPL=0.4`, `W_LOGS=6` | Within luck | Not used |
| 2026-12-26 | Before | `BUCKETS=32768 EMB=16`, with and without wider layers | 5 to 10 more values hidden | Try a smaller increase in step 5 |
| 2026-12-26 | Before | Hide cutoff 0.5, suggest cutoff 0.2 | 90 to 80 silent misses, but 16 fewer values hidden | Not used |
| 2026-12-26 | 0 | Fix skipped and dropped values. Add rules for quoted accounts, SAP imports and records, and proxy addresses | 90 to 72 silent misses, 1,214 to 1,233 hidden, 133 harmless parts as before | Used |
| 2026-12-26 | 0 | Train only on values that every rule misses, as the audit suggests | 5 to 10 fewer values hidden with both seeds | Not used. Only the miss counts use it |
| 2026-12-26 | 0 | Run every paste in the worker | Page script from 229 to 32 KB, all scripts from 436 to 239 KB. A first small paste takes about 56 ms | Used |
| 2026-12-26 | 1 | Current settings against themselves | 0.0 for each of three pairs | The comparison works |
| 2026-12-26 | 1 | `POSW=5` | -3.1, 0.0 and +4.1 | No difference |
| 2026-12-26 | 1 | Train all seeds in one process, and keep finished runs | Two ideas take 201 seconds, not 391. Repeats take none | Used |
| 2026-12-26 | 2 | Suggest at 0.2, 0.15 or 0.1 | 63, 58 or 53 silent, with 62, 98 or 152 harmless suggestions | 0.15 used |
| 2026-12-26 | 2 | First filter at 0.02, 0.01 or 0.003, not 0.03 | 0, 3 or 6 fewer silent at 0.15, with 4, 8 or 12 more harmless parts hidden | Not used |
| 2026-12-26 | 2 | **Finish line** | 1,234 hidden, 58 silent, 98 harmless suggestions, nothing newly visible | Passed, just below the limit of 100 harmless suggestions |
| 2026-12-26 | 3 | Second marking by sub-agents that saw only the guide | They agree on 688 of 693 values to hide, and found no missed one | Locked. If either marker says "either is fine", it is |
| 2026-12-26 | 4 | Layouts of 32, 60 and 81 products | 6, 8 to 12 and 13 more values hidden at the same number of harmless parts | Used |
| 2026-12-26 | 4 | A fourth batch, for IDs, types and tables of places | Nothing more | Kept, because it repairs some losses. Collecting stops here |
| 2026-12-26 | 5 | `EMB=12 H1=64`, `BUCKETS=16384 EMB=12`, `TREES=260` | +1.0, -1.0 and +0.5 | No difference. The model stays small |
| 2026-12-26 | 4 | Less weight for the layouts (`W_LAYOUT` 0.6 and 0.3) | -4.1 and -4.0 | Not used |
| 2026-12-26 | 5 | Skip the first filter when the field name is telling, such as `customerName` | Repairs values that the filter rejected and the model scored at 0.9. No more harmless parts | Used |
| 2026-12-26 | 4 | Hide at 0.4 and suggest at 0.16 | 9 fewer harmless parts hidden, 2 fewer values | Used |
| 2026-12-26 | 4 | Harmless training values that score high | 10 wrong or doubtful labels in `logs-train.txt`, such as a first name marked as harmless | Fixed |
| 2026-12-26 | 4 | **Result** | 1,249 hidden, 50 silent, 131 harmless parts hidden, 97 harmless suggestions. In products that training never uses, 610 of 746 hidden, up from 509. Two usernames are now suggestions. No password or key newly visible | Passed |
| 2026-12-26 | 5 | Half, a quarter or a tenth of the older made-up examples | +0.5, +0.9 and -4.8 | No difference down to a quarter. All kept |
| 2026-12-26 | 5 | Read 5 more words before a value and 3 more after it, and twice as many characters | About 3 more values hidden | Used |
| 2026-12-26 | 5 | The same with `EMB=12 H1=64` or `EMB=16 H1=64` | +5.3 and +4.4 on top | `EMB=12 H1=64` used. The model grows from 90 to 125 KB |
| 2026-12-26 | 5 | Table headers | None of the 50 silent misses is in a table with a header | Not tried |
| 2026-12-26 | 5 | Lower cutoffs for passwords | None of the check files has a password left to find, after rules for Redis and game servers | Not needed |
| 2026-12-26 | 5 | Full recipe with helper networks, against the quick recipe | -9.8, -2.0 and -4.7, and 30 fewer in unfamiliar products | Helper networks removed. Training takes 1 minute, not 5. Learned calibration was not tried apart, because it only rescales the scores |
| 2026-12-26 | 5 | Hide at 0.4 to 0.8 and suggest at 0.03 to 0.2, with the new model | 0.7 hides 7 fewer harmless parts, but only suggests a user after `user=` | Hide at 0.5, suggest at 0.04 |
| 2026-12-26 | 5 | Rules for names in links, bank codes, sessions, and Redis, game server and Kubernetes commands | | Used |
| 2026-12-26 | 5 | **Result** | 1,255 hidden, 46 silent, 103 harmless parts hidden, 53 harmless suggestions, 293 snippets fully protected. In products that training never uses, 642 of 746 hidden. One username that was hidden at the start of step 4 is not now. 8% slower on mixed logs | Passed. Two targets are just missed: 103 harmless parts for 100, and 5 partly hidden values for 4 |
| 2026-12-26 | 6 | Locked test, scored once | 76 to 47 silent misses, and 251 to 145 harmless parts hidden | C chosen |

Silent misses by kind, in the active files: 52 usernames, 6 other IDs, 5 passwords or keys, 4 IP addresses or hosts, 2 emails, and 1 each of person name, phone and address.

Reason for most misses: about 45 of the 52 usernames have no field name beside them, and only their position tells what they are, as in `[sofie.k]: tunnel to`.

Hard harmless values found on the way, for step 4: the product `Garden Hose` is taken for a person.
