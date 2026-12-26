# Development

[Project overview](../README.md) · [User guide](guide.md)

## Start the application

Use Node.js 20 (the CI version), 22, or 24 and later with npm.

1. Open a terminal in the project directory.
2. Run `npm ci` to install the dependencies.
3. Run `npm run dev` to start Vite.
4. Open the address that Vite shows in the terminal.

## Test the application

1. Run `npm test` to run the unit tests.
2. Run `npm run build` to build the production files in `dist`.
3. Run `npx playwright install` to install the test browsers.
4. Run `npm run test:e2e` to test the production files.
5. Run `npm run bench` to run the pipeline benchmarks. The sample of mixed logs is the one that uses the model most.

Playwright starts a local server on port 4179. Stop any other application on port 4179 before you run the tests.

## The model

The model checks the values that the rules do not match. It has two parts, and Input Kit averages their scores:

- A small neural network reads the characters of the value and the text on both sides of it.
- A set of decision trees reads features of the value, such as its length, its mix of characters, and its field name.

A fast first check skips most ordinary words. The code is in `src/core/detection/ml`. The trained weights are in `weights.ts` and `nn-weights.ts` in that directory. Do not edit these two files.

To compare the output without the model, add `?ml=0` to the address of the application.

### Evaluate a change

Start with `npm run ml:eval`. It runs each snippet as a separate input with default cleanup, first with rules alone and then with the model enabled. It checks the labels in the copied output. The default sets are [dev.txt](../ml/data/dev.txt) and [challenge.txt](../ml/data/challenge.txt). The latter covers names in several scripts, escaped JSON, repeated values, code, Markdown, and ordinary logs.

| Command | Use |
|---|---|
| `npm run ml:eval -- challenge.txt --details` | Locate problems by snippet, line and column without printing the marked values. |
| `npm run ml:eval -- --synthetic` | Check the same 700 generated snippets the trainer holds back, drawn from the training templates. |
| `npm run ml:eval -- --stress` | Check multilingual fields and ordinary messages, then compare identical names under different JSON parents. |
| `npm run ml:checks` | Score every check file, with results by kind of value and by the stage that failed. `-- --save NAME` keeps the result, and `-- --against NAME` lists the values that are no longer hidden. |
| `npm run ml:quick -- "POSW=5"` | Train a small model for each idea and compare it with the current settings, with three seeds and the same number of harmless parts hidden. |
| `npm run ml:eval -- dev.txt --candidates` | Compare the heuristic and model thresholds on individual tokens before expansion and review. |
| `npm run --silent ml:eval -- dev.txt challenge.txt --synthetic --stress --json` | Save or compare aggregate results for the same cases across revisions. |

**Count complete snippets first.** A positive snippet counts as complete only if every marked occurrence is fully masked. Two labels can cover a name with a space between them. A partial mask leaves some of the marked text visible. A review suggestion also stays visible until the user acts. Code and Markdown deliberately use this behavior.

For outright misses, check the stage that stopped detection. With **no candidate**, inspect token boundaries and field names. **Gate** means the first filter rejected every candidate. **Score** means a candidate passed that filter but fell below the model cutoff. **Other** needs inspection after scoring. Lowering the final cutoff can only help the score group.

Check the cost alongside coverage. A **control** contains no marked values. An **unmarked mask** covers text outside all annotations. **Overreach** means a mask covers an annotation and some additional text. Check the labels before counting either as a mistake. The optional candidate precision counts any overlap, even a single word of a longer value.

### Add examples

Start each snippet with `###` and a filename. Surround every occurrence that should be protected with `«` and `»`, including values already caught by rules. Add a similar example that should stay readable.

```text
### customer.json
{"customer":{"name":"«Rose»"}}
### catalog.json
{"product":{"name":"Rose"}}
```

Surround a value with `⟦` and `⟧` when masking it and leaving it are both acceptable, such as a server name or a trace ID. The evaluator then counts neither result as a mistake.

[public-test.txt](../ml/data/public-test.txt) and [commerce-test.txt](../ml/data/commerce-test.txt) are locked test sets. The first adapts log layouts from openly licensed projects, with the source and license named in each snippet. The second is written by hand in the formats that SAP Commerce, Tomcat, Solr and Kubernetes print. Every person, address, account and secret in them is invented. **Never train on these files, and never write a rule to fix one of their lines.** Write a similar case for `dev.txt` instead.

Order and cart IDs are not marked, because they stay readable.

[final-test.txt](../ml/data/final-test.txt) is a third locked set. Its layouts come from products that are not in the training or tuning files.

Each set below was scored once with the retrained model. Both columns use the current rules, so they differ only in the model and its thresholds.

| Test set | Previous model, masked | Current model, masked | Previous model, harmless text masked | Current model, harmless text masked |
|---|---|---|---|---|
| final-test.txt | 251 of 268 | 252 of 268 | 43 | 25 |
| public-test.txt | 148 of 160 | 150 of 160 | 44 | 23 |
| commerce-test.txt | 87 of 107 | 93 of 107 | 34 | 20 |
| Two private sets | 437 of 477 | 435 of 477 | 67 | 35 |
| **Total** | **923 of 1012** | **930 of 1012** | **188** | **103** |

The current model masks 19 values that the previous model missed. It misses 12 that the previous model masked. Seven of the 19 come from one address import file. The 12 include a MySQL password in a Linux audit record, an all-digit key, and several usernames. The gain in masked values is small. The drop in masked harmless text is the clearer result.

These locked sets have now been used to choose a model. [locked-test.txt](../ml/data/locked-test.txt) replaces them, with 178 products that no other file has. Score it only once, for the next final choice: `npm run ml:eval -- locked-test.txt --final`. A unit test checks that the file has not changed. Mark new examples with the rules in [MARKING.md](../ml/MARKING.md).

[layouts.ts](../ml/layouts.ts) has the line layouts of about 110 kinds of software and logs, filled with invented values. One product in five is only for checking.

Three more files hold training and tuning data. [logs-train.txt](../ml/data/logs-train.txt) has real log lines from openly licensed projects, with invented values. [log-templates.ts](../ml/log-templates.ts) writes everyday logs from templates. [logs-dev.txt](../ml/data/logs-dev.txt) has lines from other files of the same projects: compare versions on it, and never train on it. [gaps-dev.txt](../ml/data/gaps-dev.txt) has invented examples of values that earlier models missed. Use it in the same way.

Use the public cases to catch regressions. They have been used to guide changes, and the stress tests repeat templates. For a release check, set aside whole sources from unfamiliar applications before tuning. Keep repeated lines and variations of one template on the same side of the split. Include both sensitive and ordinary inputs in the scripts and formats you expect to encounter. Report each group separately.

Keep private examples local. Files matching `ml/data/real-*.txt` are ignored by Git. Run `npm run ml:eval -- real-test.txt` on a reserved file after choosing a version. Compare the exact cases gained and lost as well as totals. When you start tuning against those mistakes, reserve new examples for the next check.

### Train the model

Install [uv](https://docs.astral.sh/uv/) and start with `npm run ml:trial`. It copies the current source and training inputs to a temporary directory, compares both sets of weights on the same public examples, and runs the unit tests against the candidate. It removes the trial directory on completion, including when a test fails. A failed test makes the command exit with an error. The working weights stay in place.

The trainer uses `ml/generate.ts` and three optional files in `ml/data`. **`real-dev.txt`, `real-dev2.txt`, and `real-check.txt` are all training inputs.** Their license is unclear, so they stay out of this repository and local weights can differ from the published ones. Use `npm run ml:trial -- --synthetic-only` to reproduce the public training setup. Neither command trains on `real-test.txt`.

Decide which errors the experiment should reduce before running it. Check newly missed values and newly masked controls even when the total improves. If the tradeoff is worth keeping, `npm run ml:train` retrains in place, overwriting both weight files, the parity fixture and the training curve. It then evaluates the exported detector with the app's gate and cutoff. Run `npm test` on the final files.

## Deployment

GitHub Actions tests and builds each push to `main` or `master`. If the checks pass, the workflow publishes `dist` to GitHub Pages.

The [workflow file](../.github/workflows/deploy-pages.yml) defines the deployment steps.

The tests run in the Playwright container image. When you upgrade `@playwright/test`, change the image tag in the workflow file to the same version.
