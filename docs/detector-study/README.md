# Better inputs, same model: a study of Input Kit's detector

[Development](../development.md) · [User guide](../guide.md) · Interactive version: open [index.html](index.html) in a browser · Data: [results.csv](results.csv)

On seven logs we held back from training, Input Kit masked 135 of 145 sensitive values. Only two of the seven logs had every value masked. If you want to paste a log into an assistant, the second number matters more.

We suspected that more model training was bringing smaller and smaller returns. This study tested that idea. The result has three parts:

- **The model was rarely the problem on our new tests.** The code that feeds it never offered it 17 of the 48 values. Fixing the input, with the same weights, raised full masks from 25 to 45.
- **That fix did not help the withheld logs.** They stayed at 135 of 145. None of their marked values contain non-ASCII characters, so the main scanner change had nothing to act on.
- **Retraining did not earn its place.** The strongest trial looked better on our own tests, then lost one value and made six more unmarked masks on the withheld logs.

We kept the published weights and the 0.4 cutoff. We still do not know how well the detector works on multilingual production logs.

## How a value gets masked

```mermaid
flowchart LR
  R[Rules] --> S[Scanner] --> F[Fast filter] --> M["Model score: average of two parts"] --> O[Widen, review, write label]
```

1. **Rules** mask values with a clear shape or field name, such as an email address.
2. **The scanner** splits the remaining text into words. It offers each word with its field name and the text around it. Each offer is called a *candidate*.
3. **The fast filter** skips most ordinary words.
4. **The model** scores what is left. A small neural network and a set of decision trees each give a probability. Input Kit averages the two, and the result must reach 0.4.
5. **The output step** widens some matches to a whole name or address, handles repeated and overlapping finds, and writes labels such as `CUSTOMER_1`. In code and Markdown the model only suggests, because a mask could break the code.

A value can be lost at any step. Retraining can change steps 3 and 4. It cannot help a value that the scanner never offered.

## A perfect score that told us nothing

The public dev set has 16 snippets and, after we corrected its labels, 32 marked values. Rules catch three. The original model found the other 29, and every one of those contains a digit. A test with no failures and no plain names could not show us what to fix.

The old measurement also had two faults:

- It counted a value as found if a match touched any part of it. Masking half a name scored the same as masking all of it.
- The Python training summary used a 0.5 cutoff and skipped the fast filter. The app uses the filter and 0.4.

So we changed the measurement before we changed the detector. The new evaluator runs each snippet through the real app pipeline and checks the labels in the output. It sorts each value into one of four outcomes:

| Outcome | Meaning |
|---|---|
| Fully masked | Every character except spaces is covered. |
| Partial | Some of the value is still visible. |
| Review only | Input Kit suggests the value but leaves it visible. |
| Missed | Nothing points at the value. |

A snippet is *complete* when all its marked values are fully masked. An *unmarked mask* covers text that nobody labelled. It can be a false alarm or a gap in the labels.

We also wrote a challenge set of 36 snippets: 26 with 48 marked values between them, and ten controls with nothing to mask. It covers several writing systems, addresses, escaped JSON, repeated IDs, code and ordinary messages.

## The scanner was the bottleneck

| Challenge set | Fully masked | Partial | Review only | Missed | Complete snippets |
|---|---:|---:|---:|---:|---:|
| Original | 25 | 4 | 2 | 17 | 11 of 26 |
| Updated, same weights | 45 | 0 | 2 | 1 | 23 of 26 |
| Retrained trial | 46 | 0 | 2 | 0 | 24 of 26 |

**The scanner had never offered any of the 17 missed values.** It only recognised unaccented Latin letters, digits and a few symbols. For `{"customerName":"王小明"}` the model never ran. When we gave it the same name directly, it scored about 0.90.

The fix took several tries, and most of them made something worse first.

**Reading every script.** The first scanner for all Unicode letters fully masked 44 of 48. It also made 101 unwanted masks across 3,156 translated messages. We now require a relevant field name before a non-ASCII word without digits reaches the model. That cut the 101 to one and kept the gain. The cost is that a name in plain non-ASCII prose, with no field name, is not offered.

**Masking whole values.** For `street=45 Walnut Rd`, the original output was `street=45 VALUE_1 VALUE_2`, with the house number still visible. We added a step that widens a match to the whole field. An early version turned `user=Alice Login Failed` into one long mask. The final version stops at field boundaries and common log words. Partial masks fell from four to zero on the challenge set and from six to zero on generated logs.

**Normalising field names.** In one probe, 張 scored about 0.03 under `familyName` and 0.69 under `family_name`. The scanner now passes recognised personal field names in one spelling and leaves the source text alone. The aggregate effect was tiny: the multilingual probe moved from 2,064 to 2,065 of 2,144. That probe does not include `familyName`, so it was a poor test of this change.

The scanner costs some time. On inputs of roughly 60 KiB, a dense multilingual name log went from about 25 to 34 ms. Ordinary and ID-heavy logs gained less than a millisecond. This was one run on one machine, and the timing script was temporary.

We tuned the detector while looking at the challenge set. Its gain shows that specific bugs are fixed. It does not estimate accuracy on new logs.

## The Rose test

Finding more names is easy if you mask everything. This pair checks for that:

```json
{"customer":{"name":"Rose"}}
```

```json
{"product":{"name":"Rose"}}
```

The scanner passed only the nearest field, `name`, so the two inputs looked identical to the model. We built a probe with 25 words under 18 personal parents and 18 ordinary ones, each in its own document. A good result has a high first number and a low second one.

| Stage | Personal names masked, of 450 | Ordinary names masked, of 450 |
|---|---:|---:|
| Original detector | 216 | 216 |
| Broad Unicode scanner | 432 | 432 |
| Every parent added to the field | 295 | 136 |
| Selected parents (updated) | 438 | 243 |
| Selected parents, retrained trial | 438 | 242 |

The first two rows have equal numbers on both sides. The broad scanner found twice as many names and was no better at telling a person from a product.

Adding every parent lost too many personal names. The selected approach reuses personal fields the model already knows, such as `customer_name`, and passes a few catalog words, such as `product`, as the field. Any other parent falls back to plain `name`.

**This is still worse than the original on ordinary names, by 27.** The total also hides a split that we found while writing this study:

| Ordinary parents | Original | Updated |
|---|---:|---:|
| Eight on the catalog list, such as `product` and `service` | 96 of 200 | 3 of 200 |
| Ten not on the list, such as `store` and `event` | 120 of 250 | 240 of 250 |

On listed parents the problem is nearly gone. On the others it doubled. The list and the probe arrived in the same change, so the first row is the optimistic one. A new application will bring parents that nobody listed, and extending the list one word at a time will not keep up.

## All results

Each group of three reads original → updated → retrained trial. The sets answer different questions, so do not add them together.

| Set | What it is | Fully masked | Complete snippets | Unmarked masks |
|---|---|---:|---:|---:|
| Public dev | Handwritten, used for earlier changes | 32 → 32 → 32 of 32 | 14 → 14 → 14 of 14 | 3 → 3 → 2 |
| Challenge | Handwritten, used during this work | 25 → 45 → 46 of 48 | 11 → 23 → 24 of 26 | 3 → 3 → 2 |
| Generated logs | Shares templates with training data | 2,281 → 2,287 → 2,287 of 2,293 | 649 → 655 → 655 of 661 | 4 → 4 → 4 |
| Multilingual probe | Generated from a small word list | 398 → 2,065 → 2,131 of 2,144 | 398 → 2,065 → 2,131 of 2,144 | 7 → 1 → 0 |
| Nested names probe | Generated, the Rose test | 216 → 438 → 438 of 450 | 216 → 438 → 438 of 450 | 216 → 243 → 242 |
| **Withheld logs** | Seven local logs kept out of training | **135 → 135 → 134 of 145** | **2 → 2 → 2 of 7** | **24 → 24 → 30** |

On the withheld logs, rules alone masked 112 values, completed one log and made 12 unmarked masks. The model added 23 values, one complete log and 12 unmarked masks.

The ten withheld misses have a different pattern from the challenge set. The scanner lost one, the fast filter stopped four, and five scored below 0.4. Nine of ten reached the model. That is the best argument here for training again, but ten misses from seven logs are too few to train toward.

## Moving the cutoff

Lowering the cutoff from 0.4 to 0.3 looks free on the challenge set. The same move on other sets is not. These counts are for single words, before widening and review. Touching any part of a value counts as a find, so do not compare them with the mask counts above.

| Set (updated detector) | Found at 0.4 | Found at 0.3 | False alarms at 0.4 | False alarms at 0.3 |
|---|---:|---:|---:|---:|
| Challenge | 36 of 38 | 38 of 38 | 4 | 4 |
| Generated logs | 2,160 of 2,166 | 2,160 of 2,166 | 3 | 35 |
| Multilingual probe | 2,065 of 2,144 | 2,128 of 2,144 | 1 | 3 |
| Nested names probe | 438 of 450 | 450 of 450 | 243 | 254 |

We kept 0.4. The one missed challenge value shows what that costs. The two words of سلمى حسن score 0.398 and 0.399. The network gives them 0.020 and the trees give them 0.777, so the average lands just under the line.

## Retraining

| Attempt | What improved | What went wrong |
|---|---|---|
| Original recipe, retrained locally | No result recorded | Weights differed from the published files. We did not isolate why. |
| 180 multilingual examples added (the trial in the tables) | One more challenge value, 2,131 of 2,144 on the multilingual probe | One withheld value lost, none gained, unmarked masks up from 24 to 30 |
| 200 generated profiles | No gain recorded | Started masking `admin` in `role=admin`. An existing test caught it. |
| More negative examples | No reliable gain | The follow-up did not settle the question. |
| The strongest recipe again, after parent context | No gain recorded | Four more generated-log misses and three more unmarked challenge masks than the earlier run |
| A seeded version of the added examples | Passed the unit tests | Missed more names on the nested probe |
| Current recipe with local logs | No gain recorded | One of 173 tests failed: unmarked challenge masks rose from three to four |
| Current recipe, public data only | Generated logs rose from 2,287 to 2,289 full masks | Seven tests failed |

In the fifth attempt, parent context had changed only two positive training candidates. When so small a change moves the results, one good run may be luck. These runs do not prove a single cause.

One lost value does not show that the trial is worse in general. It shows no sign of the improvement that our own tests promised, and that was the question.

## Decisions

| Decision | Why | What it costs |
|---|---|---|
| Read every script | All 17 outright challenge misses never reached the model. | More time on dense multilingual logs |
| Require a relevant field for non-ASCII words without digits | Unwanted masks on translated messages fell from 101 to one. | Names in plain non-ASCII prose are not offered. |
| Widen matches to whole values | No partial masks remain in the public sets. | More rules about where a value ends |
| Use selected parents only | Using all of them dropped personal names from 432 to 295. | Unlisted ordinary parents are still masked. |
| Keep the 0.4 cutoff | At 0.3, false alarms on generated logs rose from 3 to 35 with no new finds. | One challenge name stays visible at 0.399. |
| Keep the published weights | The one trial tested on withheld logs did not improve them. | 79 multilingual probe values stay missed. The trial missed 13. |

## What would justify another training run

*This section is a proposal. None of it has been done.*

Seven logs cannot settle the question. If they were a random sample, 2 of 7 would fit a true rate anywhere from about 4% to 71%. With 100 logs and a similar share, the range narrows to roughly 20% to 39%. We calculated these exact 95% binomial intervals for this study. The 145 values do not rescue the sample, because they come from the same seven logs and include only 75 distinct strings.

1. **Collect 50–100 examples** from unfamiliar applications, labelled by someone who did not tune the detector. Include multilingual logs and near-identical harmless versions.
2. **Split by application or template family** before training.
3. **Set the acceptable tradeoff first.** Count complete inputs, then values, and fix a limit for new unmarked masks.
4. **Read every newly missed value**, even when the total improves.
5. **Repeat with several random seeds** and report all of them.

Train again if the new sample shows misses at the filter or the score that repeat across applications. If they stop at the scanner, fix the scanner.

The withheld logs have now been consulted, so they can no longer serve as a fresh test.

## Reproduce the numbers

The updated detector is commit `cf1d6fa` (#31). The original is its parent, `0e16a84`. Run these commands on `cf1d6fa`.

```sh
npm ci
npm run ml:eval -- challenge.txt --details
npm run --silent ml:eval -- dev.txt challenge.txt --synthetic --stress --candidates --json
npm test

# Example scores in the interactive version
npx tsx docs/detector-study/trace.ts .
```

For the original detector, put the `ml` directory from `cf1d6fa` and the `src` directory from `0e16a84` in a separate copy, then run the same evaluation. For the split by parent, run `npm run ml:eval -- --stress --details` and count the unmarked masks by filename. Do not use `npm run ml:train` to check these numbers, because it overwrites the weights.

**Reproduced for this study:** all public results for the original and updated versions, which matched the supplied reports exactly, the split by parent, and the example scores.

**Recorded earlier and not rerun:** the withheld logs, the retraining results, the timing run, and the intermediate scanner and parent stages. The trial weights were deleted, so nobody can recreate that exact candidate.

**Unknown:** accuracy on multilingual production logs, how the ten withheld misses are spread across the logs, and why retraining the original recipe gave different weights.
