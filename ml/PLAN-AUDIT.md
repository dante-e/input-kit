# Training plan audit

Reviewed December 26, 2026 · [Original plan](PLAN.md) · Working tree based on `b3de6f2` (with uncommitted harness edits)

**Overall assessment — 8/10.** Keep the architecture and the emphasis on better examples. Fix several concrete pipeline, training, and UI bugs first, tighten the browser weight/latency guardrails, and revise the evaluation and release criteria before investing in collection and training. A threshold change already meets Step 1’s three numerical targets only by leaving 16 more sensitive values visible before review.

## 1. Reproduced baseline

The ten check files contain 435 snippets and 1,317 marked sensitive occurrences. Each occurrence counts separately, including repeats.

| Outcome | Rules only | Rules + ML |
|---|---:|---:|
| Fully hidden | 1,004 | 1,214 |
| Partially hidden | 2 | 5 |
| Suggested only | 0 | 8 |
| Silently missed | 311 | 90 |
| Harmless masks | 33 | 133 |
| Harmless suggestions | 0 | 3 |
| Masks extending beyond the intended value | 22 | 23 |
| Positive snippets fully protected | 187 | 276 |
| Fully hidden recall | 76.2% | 92.2% |

ML fully hides 210 additional sensitive occurrences and introduces 100 additional harmless masks. The 313 values the rules fail to hide completely include two partial masks.

Three of the ten check files (`dev.txt`, `challenge.txt`, `complex.txt`) are already 100% saturated (0 misses, 0 harmless masks, 0 overreach). Keep them as regression checks, but report them separately from the seven active check files so saturated suites do not dilute progress metrics. Also note that `logs-dev.txt` shares upstream repositories (`crowdsecurity/hub`, `log2timeline/plaso`, `tstack/lnav`) with `logs-train.txt`, so it is not a clean product-level holdout.

### Where the 90 silent misses occur

| Failure stage | Misses | Share |
|---|---:|---:|
| Candidate never generated | 12 | 13.3% |
| Rejected by first-stage gate | 27 | 30.0% |
| Below final model threshold | 49 | 54.4% |
| Other pipeline behavior | 2 | 2.2% |

With the earlier stages unchanged, 39 of 90 misses never reach the final classifier. A larger final network alone cannot recover them.

### Resolved discrepancies from the baseline

- **333 vs 313 count mismatch (real training/eval bug).** The plan’s seven-file score table sums to 333 while the ten-file end-to-end baseline reports 313. The root cause is in [labelSnippet](snippets.ts#L96-L116): it calls only `collectRuleFindings()` and skips the rest of the deterministic non-ML pipeline (`scanEncodedPayloads`, `addFullNames`, `addViewFindings`, `findCompanions`, `findRelatedCopies` in [orchestration.ts](../src/core/detection/orchestration.ts#L276-L299)). Consequently, `labelSnippet` thinks rules missed **411** occurrences across all ten files (**332** across the seven active files) versus **313** end to end. Because both [export.ts](export.ts#L26) and [missReason](pipeline-eval.ts#L68-L85) call `labelSnippet`, the trainer is currently training on positives already handled deterministically, and miss-stage attribution can misclassify decoded-view cases.
- **The 2 `"other"` misses are deterministic post-filter bugs, not ML failures.** Both occur in `commerce-test.txt`:
  1. `payment-callback.log` (`req_bill_to_address_postal_code=«903 26»`): Stage 2 scored `"903"` at **0.976** (`POSTAL`), then [isOrdinaryWords](../src/core/detection/orchestration.ts#L789) deleted it because it drops all 1–3 digit numbers except `CVV|PIN|OTP|CODE|SECRET|PASSWORD`, while [POSTAL_END_RE](../src/core/detection/ml/whole-values.ts#L17) only widens UK/Canadian postal codes (not Swedish `NNN NN` codes).
  2. `idoc.txt` (`ORT01=«Madrid»`): Stage 2 scored `"Madrid"` at **0.778**, fell back to `labelPrefix: 'VALUE'`, and [isOrdinaryWords](../src/core/detection/orchestration.ts#L794) unconditionally drops `VALUE` whenever `isCommonWord` matches (`madrid` is in `word-lists.ts`), even immediately after an explicit `=`.

## 2. Threshold experiments

I tested all six proposed combinations in temporary copies using the current weights. In [scanMlCandidates](../src/core/detection/ml/index.ts), I allowed all candidates between the review and hide cutoffs to enter review. Existing handling of unknown JSON name fields and model disagreement remained in place.

| Hide cutoff | Suggest cutoff | Silent misses ↓ | Harmless masks ↓ | Harmless suggestions ↓ |
|---:|---:|---:|---:|---:|
| Current policy | Current policy | 90 | 133 | 3 |
| 0.35 | 0.10 | 67 | 131 | 157 |
| 0.35 | 0.20 | 80 | 131 | 66 |
| 0.50 | 0.10 | 67 | 94 | 192 |
| **0.50** | **0.20** | **80** | **94** | **99** |
| 0.60 | 0.10 | 67 | 81 | 204 |
| 0.60 | 0.20 | 80 | 81 | 111 |
| Step 1 target | | ≤80 | ≤100 | ≤100 |

Only **0.50 / 0.20** meets all three numerical targets. Its impact on automatic protection is the main concern.

| Outcome | Current | 0.50 / 0.20 |
|---|---:|---:|
| Fully hidden | 1,214 | 1,198 |
| Suggested only | 8 | 34 |
| Partially hidden | 5 | 5 |
| Silently missed | 90 | 80 |
| At least partly visible before review | 103 | 119 |
| Positive snippets fully protected | 276 | 271 |

Silent misses fall by 11%, while sensitive occurrences still visible before review increase by approximately 16%. Because the Copy button never blocks on unreviewed items ([output-pane.ts](../src/ui/output-pane.ts#L293-L312)), someone copying the output without reviewing suggestions would receive less protection.

### Code-verified UI and propagation gaps for Step 1

Before widening suggestions, three concrete behaviors in the app must be fixed so Step 1’s UX requirements actually hold:

- **Occurrence inflation in footer and Copy button.** [pipeline.ts](../src/core/pipeline.ts#L163-L173) increments `byCategory[cat].suggested` once per occurrence, not per unique value. Both [countUnreviewed](../src/ui/footer.ts#L36-L42) and `Copy · N unreviewed` read that raw occurrence count—so one noisy suggestion repeated 50 times in a log reads `Copy · 50 unreviewed`, even though [groupFindings](../src/ui/review-bar.ts#L52-L84) collapses it into a single row.
- **Category-split review keys break "one click hides every copy".** Decisions are keyed by `${category}:${lookupKey}` ([review.ts](../src/core/review.ts#L35-L37), [review-bar.ts](../src/ui/review-bar.ts#L56)). Because [inferMlLabel](../src/core/detection/ml/label.ts#L249-L327) assigns different categories depending on local wording (e.g., `identifier` for `for alice` vs `possible_credential` elsewhere) and [scanMlCandidates](../src/core/detection/ml/index.ts#L171) does not seed `known` for `needsReview` items, the same literal can split across multiple review rows so clicking one does not hide the others.
- **Unemitted copies stay visible after clicking Review.** [findModelValueCopies](../src/core/detection/orchestration.ts#L832-L836) skips `needsReview` findings. If a username is suggested on one line (score 0.25) and missed on another line (score 0.15), accepting the suggestion will not mask the second occurrence unless copy propagation runs for user-accepted suggestions or creates a literal override.

**Recommendation.** Keep the suggestion experiment, fix the three UX/propagation issues above, and require automatic protection to hold steady (`≥1,214` fully hidden on the check files, with `0` newly exposed passwords or keys).

## 3. What to preserve

- **Data before model size.** The application already combines deterministic rules, candidate extraction, a fast linear gate, ContextNet, gradient-boosted trees, calibrated blending and quantized browser inference. Improve coverage and examples before increasing capacity.
- **Product-level splits.** Holding out entire products tests unfamiliar formats. Extend the checks to related templates and shared logging frameworks.
- **Matched negatives.** Pair sensitive examples with similar harmless lines so the model must learn the distinctions within each format.
- **End-to-end evaluation.** The evaluator checks emitted replacements and captures overlap, incomplete masking and propagation. Keep it as the authority for release decisions.
- **Performance constraints.** Maintain a strict compressed-size budget, browser benchmark, Python-to-TypeScript parity tests and browser coverage.
- **Experiment history.** Keep rejected experiments and record why they were rejected. Include the configuration, dataset version and measured outcome.

For example, these similar lines exercise different decisions under the proposed username policy.

```text
User alice.smith authenticated successfully
User root authenticated successfully
User authentication failed
User service started successfully
```

## 4. Changes to make before training

### Critical — Fix pipeline and trainer data bugs first

Before collecting data or sweeping models, fix three cheap, high-leverage bugs in the existing code:

1. **Deterministic post-filters (2 misses) and candidate extraction (12 misses).** Fix the two `isOrdinaryWords` / `POSTAL_END_RE` drops in `commerce-test.txt` and inspect the 12 `noCandidate` misses.
2. **Align [labelSnippet](snippets.ts#L96-L116) with the full non-ML pipeline.** Training export and miss-stage reporting should agree with `runPipeline(..., experimentalMl: false)` so ML is trained only on genuinely missed values.
3. **Fix real-log validation and `is_real` detection in [train.py](train.py#L696-L700).** Currently:
   ```python
   is_real = W_all > 1.5
   train_mask = is_real | ((S_all % 5) != 0)
   val_mask = (~is_real) & ((S_all % 5) == 0)
   ```
   This puts **zero real log rows** into `val_idxs`—meaning the printed Stage-1 gate held-out recall ([train.py](train.py#L974-L977)) is synthetic-only and hides poor real-log gate recall. Worse, experimenting with `W_LOGS <= 1.5` silently flips `logs-train.txt` from real to synthetic, altering train/val splits, K-fold grouping, teacher calibration and FAST-DAD sampling. Identify real logs explicitly by group name (`g`), not sample weight, and include a real-log product split in validation.

### Critical — Measure automatic protection and review burden separately

A model can reduce silent misses by flagging nearly everything. Track these outcomes independently.

| Metric | Definition |
|---|---|
| Automatic recall | Share of marked occurrences fully hidden without intervention |
| Detection recall | Share fully hidden or correctly flagged for review, with partial coverage reported separately |
| Complete-snippet protection | Share of positive snippets with every marked value fully hidden |
| False masks | Harmless content incorrectly hidden |
| Review burden | Unnecessary suggestions, distinct review actions and affected snippets |

Report partial masks and overreach separately. The baseline has 23 masks extending beyond the intended value. Verify that accepting a suggestion covers the complete value, since the evaluator currently credits any overlapping review. Report how many snippets receive unnecessary suggestions and the worst affected snippets. A low average can conceal a few unusable logs.

### Critical — Move measurement ahead of threshold tuning

Run Step 2 before Step 1. Extend [pipeline-eval.ts](pipeline-eval.ts) and [quick.ts](quick.ts) to report the same outcomes by category, product and failure stage, separating the 3 saturated regression files from the 7 active check files. Compare candidates at matched false-mask and review budgets. Check that comparing identical configurations reports no difference.

### Critical — Protect the locked evaluation (pragmatically sized)

A checksum detects changes to the test file. Preventing its contents from influencing development requires additional controls.

- Exclude the locked set from ordinary training, evaluation and experiment copies.
- Maintain an explicit manifest of training, development and locked products. Check for overlapping sources, products and normalized templates (and account for the existing repo overlap between `logs-train.txt` and `logs-dev.txt`).
- Clearly identify former test files as development data. [quick.ts](quick.ts) already uses them to compare ideas.
- Freeze rules, extraction, weights, cutoffs and acceptance criteria before evaluation.
- Return aggregate results for release decisions. Retire the set once individual failures are examined for development.

Keep collection scope proportional to a small in-browser app rather than turning it into a multi-week benchmark project:

| Collection goal | Practical target | Notes |
|---|---:|---|
| Values missed by rules | 250–300 | Freeze "rules missed" against a fixed baseline commit |
| Independent unseen products | 30–40 | None overlapping training or check files |
| Harmless control snippets | 100–200 | Explicit false-mask / review-burden check |
| Maximum share per product | ≤5% | Prevents one format from dominating the score |

### High — Evaluate the early gate together with Stage 2 and suggestions

The gate rejects 27 of the 90 silent misses. Its probability cutoff is 0.03 in [train.py](train.py#L53). Bypassing the production scan’s gate with the current weights recovered only four net auto-masked misses while adding 18 harmless masks:

| Metric | Current | Gate bypassed |
|---|---:|---:|
| Silent misses | 90 | 86 |
| Fully hidden | 1,214 | 1,218 |
| Harmless masks | 133 | 151 |
| Overreaching masks | 23 | 24 |

Inspecting what Stage 2 actually scores on those 27 gate-rejected misses explains why:

| Stage 2 hybrid score | Gate-rejected misses |
|---|---:|
| `< 0.05` | 12 |
| `0.05–0.10` | 3 |
| `0.10–0.20` | 4 |
| `0.20–0.35` | 5 |
| `≥ 0.35` | 3 |

Only 3 of the 27 would be auto-masked today (plus 1 via propagation/widening = 4 net), while **9 sit in the `0.10–0.35` suggestion band**. Keep the gate, fix its synthetic-only validation split in `train.py`, and re-tune its threshold *alongside* Step 1 suggestions and retrained Stage 2 weights rather than treating it as a standalone auto-masking fix. Measure latency impact on a realistic log benchmark, not just the synthetic 10 MB payload.

### High — Use paired seed comparisons

The proposed worst-run versus baseline-average rule can reject a consistent improvement. This hypothetical example illustrates the issue.

| Seed | Current misses | Candidate misses | Improvement |
|---|---:|---:|---:|
| 0 | 90 | 85 | 5 |
| 1 | 96 | 91 | 5 |
| 2 | 84 | 79 | 5 |
| Average | 90 | 85 | 5 |

The worst candidate run has 91 misses, exceeding the baseline average of 90. Every paired run improves by five.

Use identical seeds for baseline and candidate. Report each paired difference, its mean and worst result across three seeds (and use more only for close finalists). Document which sources of randomness vary: in [train.py](train.py), `SEED` currently changes only final ContextNet training, while `hgb_student` (`random_state=0`) and `gate_clf` (`random_state=0`) remain fixed.

### High — Separate quick training from the teacher-network decision

`QUICK=1` changes multiple components at once: it skips the offline teacher ensemble, the 30,000 FAST-DAD transfer rows, Born-Again Gen-2 refinement, and OOF blend/temperature calibration (hardcoding `best_alpha = 0.62, temp_scale = 1.0` in [train.py](train.py#L1022-L1028)). A raw quick-versus-full comparison therefore cannot isolate whether the teachers help.

Run a lean three-way check before deleting teachers:

| Experiment | Question |
|---|---|
| `QUICK=1` (as-is) | Fast screening baseline |
| `QUICK=1` + learned OOF blend/temperature | How much of the full gap is just calibration? |
| Full pipeline (teachers + FAST-DAD + Gen-2) | Do teachers + transfer rows beat calibrated `QUICK=1`? |

Keep the helper networks only if the full pipeline clearly beats calibrated `QUICK=1` across paired seeds.

### High — Replace the three-failure stopping rule

Set a fixed hypothesis list and compute budget instead of stopping after three consecutive misses. Three failed experiments on context or data mixtures should not block testing a structural or capacity change that already showed preliminary promise.

### High — Validate the fallback release

Steps 1 and 4 can change output even with the original weights. Freeze three candidates before opening the locked set.

| Candidate | Contents |
|---|---|
| A | Released pipeline |
| B | Released weights with proposed rules, extraction, post-filter and suggestion changes |
| C | Complete improved pipeline with new weights |

Evaluate all three in one predefined release evaluation. Specify acceptance criteria and selection order for B and C in advance. Retain A if neither qualifies.

## 5. Training data priorities

### Classify errors before scaling collection

Give each failed occurrence a sensitive category and a failure reason.

- **Categories** — username, personal name, email, physical address, password, API key or token, sensitive identifier, other.
- **Failure reasons** — absent candidate, incorrect boundary, gate rejection, insufficient context, incorrect classification, unsuitable threshold, post-filter drop, overlap or resolution problem, incorrect annotation.

Use these labels to separate training problems from application changes.

### Collect difficult negatives systematically

Include service accounts, package and dependency names, classes and methods, file paths, ordinary words resembling names, database tables and columns, configuration properties, product identifiers, order and cart identifiers, timestamps and build identifiers. Prioritize examples that resemble missed usernames.

### Track diversity alongside volume

Keep 1,500 real positive examples as a directional milestone, not a rigid gate if gains appear earlier. Track products, normalized templates, distinct contexts, value shapes, positives per category and near-duplicate rates. Distinguish genuine log layouts with substituted values from entirely generated layouts. Preserve realistic value shapes and repeated identities during substitution.

### Test synthetic mixtures

Retain 100%, 50%, 25%, 10% and 0% of synthetic examples in separate experiments while keeping real data fixed. Preserve coverage of rare credentials and formatting edge cases.

### Strengthen annotation quality

Write a concise marking guide before collection covering ambiguous cases (`⟦optional⟧` vs `«required»`). Double-mark the locked test set, settle disagreements, and manually spot-check a sample since two agents can share the same blind spots. Retain licensing and source records and verify that substitutions introduce no artificial clues.

## 6. Model experiments in priority order

1. **Context length + hasher updates (must change together).** Widening `LEFT_CTX_LEN` / `RIGHT_CTX_LEN` in [candidates.ts](../src/core/detection/ml/candidates.ts#L34-L35) from `36/28` to `72/48` or `96/64` is **mostly a no-op today**: [hashLeftSlice](../src/core/detection/ml/context-net.ts#L318-L378) / [hash_left_raw](train.py#L195-L248) only extract **at most 3 words** and the **last 14 characters**, and [hashRightSlice](../src/core/detection/ml/context-net.ts#L434-L475) / [hash_right_raw](train.py#L297-L336) only extract **at most 2 words** and the **first 14 characters** (and `features.ts` only uses `lLast`, `rFirst`, `leftWordCount`, `lastLeftWordLen`). Update the hashers (e.g., more words, wider char-gram span, or coarser distant-word buckets) in both `context-net.ts` and `train.py` alongside any window-width sweep, and pass the parity test first.
2. **Structural information.** Test column index and count, delimiter type, quoting, nearby fields, JSON ancestry, position relative to timestamps and log levels, and preceding table headers.
3. **Hard-example mining.** Inspect high-confidence false positives, low-confidence positives, gate rejects, disagreement between the neural network and trees, and incorrect boundaries.
4. **Category-specific thresholds.** Start with credentials (keep the lower auto-hide cutoff for passwords, keys and tokens). Add separate policies for usernames or ambiguous identifiers only where validation data clearly supports them.
5. **Larger model — with tighter browser-first budgets.** The current built bundles are `index-*.js` at **229.0 KB gzip** (552.6 KB raw) and `processor.worker-*.js` at **206.8 KB gzip** (465.8 KB raw), with `weights.ts` + `nn-weights.ts` (**90.4 KB gzip**, 145.1 KB raw) duplicated in both because [worker-client.ts](../src/worker/worker-client.ts#L31) runs `< 64 KiB` synchronously on the main thread and `≥ 64 KiB` in the worker.
   - **Tighten the model ceiling to ≤150–200 KB compressed** (not 500 KB). A 500 KB compressed model would be 5.5× the current ~90 KB model advertised in [README.md](../README.md#L24), more than triple total JS transfer size, and expand ~4× in RAM because [unpackContextNet](../src/core/detection/ml/context-net.ts#L75) eagerly dequantizes int8 weights into `Float32Array`s at module import time.
   - **Fix loading before growing capacity:** load weights once (eliminate main-thread/worker duplication) and defer `unpackContextNet` until first ML scan so initial page load stays unnoticeable.
   - **Fix the latency benchmark first:** [benchmark.ts](../tests/bench/benchmark.ts#L22-L37) repeats two synthetic lines where rules cover email/IP and Stage 1 rejects nearly every remaining token, so it barely exercises Stage 2. Add a realistic multi-format log benchmark before trusting the 10% latency budget.

Structural features are especially promising for tables like this one.

```text
TIME       USERNAME       STATUS
12:30:01   john.smith     success
12:30:02   mary.jones     failed
```

A same-line window cannot reach the preceding header, regardless of its width. Test header and column information before substantially increasing network size.

## 7. Engineering improvements

| Change | Benefit |
|---|---|
| Pass thresholds through config/env instead of regex-editing `index.ts` | Clean sweeps (currently `quick.ts` edits `index.ts` and only checks `[0.35, 0.7, 0.9]`) |
| Separate saturated files (`dev`, `challenge`, `complex`) from active check files in output | Prevent padded recall from hiding real movement |
| Fail when expected datasets are missing and print exact inputs used | Prevent silent skips in [quick.ts](quick.ts) and [export.ts](export.ts) |
| Save machine-readable experiment results with code revision and input hashes | Compare runs reliably over time |
| Cache exports by configuration and input hashes | Avoid repeated preprocessing |
| Compare deployed, quantized artifacts end to end | Catch export, propagation and integration regressions |
| Add a realistic multi-format log case to [benchmark.ts](../tests/bench/benchmark.ts) | Actually measure Stage 2 and gate latency changes |

## 8. Recommended execution order

| Stage | Work | Priority |
|---|---|---|
| 0 | Fix cheap bugs: 2 post-filter drops, 12 `noCandidate` misses, `labelSnippet`, `is_real`/real `val_mask`, suggestion UI counting/grouping, duplicate worker bundle + lazy unpack, realistic benchmark | Critical |
| 1 | Upgrade `quick.ts` / `pipeline-eval.ts` (paired seeds, separated metrics, active vs saturated split) and build pragmatic locked test (250–300 rule-missed values, 30–40 unseen products) | Critical |
| 2 | Ship Step 1 guarded suggestions (holding auto-masking steady, zero credential regressions) | High |
| 3 | Collect targeted real positives and hard negatives (usernames, audit passwords, tables, prose) | Highest training priority |
| 4 | Run lean `QUICK=1` / calibration / teacher check and synthetic-mixture experiments | High |
| 5 | Test context-hasher + window upgrades, structural features, real-log gate retuning, and modest capacity increases (≤150–200 KB gzip) | High |
| 6 | Freeze finalists A / B / C and score once on the locked test | Critical |

Locked-test collection can proceed alongside Stage 0/1 if the test remains strictly isolated.

## 9. Proposed success criteria

These are **end-of-project** development targets for the existing 435 snippets (after data, rule, and model improvements—not achievable by Step 1 threshold tuning alone, which should instead target fewer silent misses while keeping `fully hidden ≥ 1,214`).

| Metric | Current | End-of-project target |
|---|---:|---:|
| Silent misses | 90 | ≤67 |
| Fully hidden sensitive occurrences | 1,214 | ≥1,214 |
| Partial masks | 5 | ≤5 |
| Harmless masks | 133 | ≤100 |
| Harmless suggestions (distinct groups / occurrences) | 3 | ≤100 (and low per-snippet worst case) |
| Overreaching masks | 23 | ≤23 |
| Fully protected positive snippets | 276 | ≥276 |
| Previously hidden credentials newly exposed | — | 0 |
| Compressed model size (gzip, loaded once) | ~90 KB | ≤150–200 KB |
| Realistic multi-format + 10 MB benchmarks | ~4.0 s (synthetic 10 MB) | ≤10% slower on both |

For the locked test, retain the 25% relative reduction in silent misses. Require automatic protection to hold steady, impose explicit review and false-mask budgets, and define category regression limits before evaluation. Compare individual credential outcomes so new successes cannot offset newly exposed secrets.

## 10. Final assessment

| Area | Rating |
|---|---:|
| Overall strategy | 9/10 |
| Data collection strategy | 9/10 |
| Model architecture direction | 8/10 |
| Experiment design | 6.5/10 |
| Evaluation methodology | 6.5/10 |
| Statistical rigor | 6/10 |
| Performance awareness | 7.5/10 |
| Release safeguards | 7/10 |
| **Overall** | **8/10** |

The highest priorities are: (1) protect automatic masking while reducing silent misses, (2) fix the concrete pipeline, training-split, context-hasher, and suggestion-UI bugs before scaling collection or retraining, (3) keep the model genuinely small and unnoticeable in the browser (≤150–200 KB gzip, single-loaded, lazily unpacked, benchmarked on realistic logs), and (4) keep the locked test and evaluation workflow disciplined without over-engineering it.

### Verification scope

This audit reproduced the baseline on the ten check files, tested six threshold pairs, bypassed the gate, inspected Stage 2 scores on all 27 gate-rejected misses, traced the 2 `"other"` misses and the `labelSnippet` vs `evaluatePipeline` count mismatch, audited the ContextNet hashers, `train.py` splits, suggestion UI/decision code, `context-train.jsonl` distributions, `logs-dev.txt`/`logs-train.txt` repo overlap, `benchmark.ts`, and gzipped production bundle/weight sizes. No model was retrained and the full release suite was not run. Note that the reviewed working tree contains uncommitted edits over `b3de6f2` across six tracked files plus untracked `ml/quick.ts`, `ml/PLAN.md`, and `ml/PLAN-AUDIT.md`; clean or commit that scaffolding before starting experiments.

To reproduce the baseline from the repository root with the reviewed working tree, run the following command.

```sh
npm run --silent ml:eval -- logs-dev.txt gaps-dev.txt dev.txt challenge.txt complex.txt final-test.txt public-test.txt commerce-test.txt real-final.txt real-test.txt --json
```
