# Input Kit

Prepare logs, API responses, and code for an AI assistant.

**Product plan · Draft 2 · 19 December 2026**

## Product decision

Build a static page for developers who already have debugging data on the clipboard. The main task is to prepare one message that a developer can inspect before they send it.

Start with one paste. Let the developer add more input when the problem involves several files. Keep the original text in memory until the developer clears the workspace or closes the page.

Use **Input Kit** as the product name. Use **input-kit** for the repository. Use **Input Kit · Prepare logs and code for AI** as the page title. Confirm the domain price and availability before registration. Other software uses the name InputKit. Use the descriptor in search results and on GitHub.

## First use

A developer needs to find the cause of a payment failure. They have a log and a response from the order service.

1. Paste the log.
2. Select **Add input**.
3. Paste the JSON response.
4. Check the proposed changes.
5. Select **Copy output**.

Example input

```text
INFO retry order=ORD-8841 email=maya@example.com
INFO retry order=ORD-8841 email=maya@example.com
ERROR order=ORD-8841 payment timeout
```

```json
{"orderId":"ORD-8841","email":"maya@example.com","payment":{"result":"timeout"}}
```

Example output (Markdown) after the user selects **Collapse repeats** and masks the order ID

````markdown
## Service log
```text
INFO retry order=ORDER_1 email=EMAIL_1  [2 occurrences]
ERROR order=ORDER_1 payment timeout
```

## API response
```json
{"orderId":"ORDER_1","email":"EMAIL_1","payment":{"result":"timeout"}}
```
````

The developer can still connect the error to the order. The recipient can see the retry count. Neither section contains the original email address or order ID.

**Acceptance test.** The same value gets the same label in both sections. Different values get different labels. Once assigned in a session, labels stay bound to their values in the workspace map even when sections are reordered or edited. The copied text matches the output preview exactly.

## Interface

Use the dark surfaces, compact controls, and type sizes from JSON Grid. Document those surface, border, typography, and spacing tokens locally in the stylesheet before Stage 1 so the repository is self-contained. Use one accent for the selection. Reserve amber for findings that need review. Use text labels with color.

| Area | Contents |
|---|---|
| Header | Input Kit, Add input, Add files, Paste, more options |
| Left pane | Original text (bounded read-only view for large sources), with a source list when there are two or more inputs |
| Right pane | Exact output (bounded preview for large outputs), with optional change highlights |
| Review bar | Findings by type, cleanup options, output format |
| Footer | Size change, unresolved findings, Copy output |

Keep **Paste** prominent on an empty page. Make **Copy output** the primary action when the output is ready. On a narrow screen, switch between **Input** and **Output**. Keep the copy action visible.

- Start with an empty editor and a **Try example** link. Load only synthetic data in the example.
- A paste inside the editor or any other text input (such as a source name or custom mask field) follows normal input rules. A paste outside editable controls fills an empty workspace or adds a new source when content already exists.
- Show one short summary, for example, “4 replacements · 2 repeated lines”. Select a count to inspect the changes.
- Let the user select text and apply **Mask everywhere**. Show the number of occurrences before replacement. Store user decisions (**Mask everywhere**, **Keep**, and custom literals or field names) by value or rule rather than raw character offsets so they survive edits and reordering.
- Let the user undo workspace actions (review decisions, cleanup toggles, and removed sources) and restore removed sources, while leaving native `Ctrl/Cmd+Z` intact inside text inputs. Keep the original text separate from the output.
- Do not show an “all safe” indicator. Use “No matches found” when no rule matches the input.
- Keep keyboard commands familiar. Use Ctrl or Command with V to paste. Use Escape to close the review panel. Keep normal text-copy commands intact.

## Release 1

### 1. Mask sensitive values

Use local rules first. Each rule returns a source ID, start and end positions, a category, and a reason.

| Default | Examples |
|---|---|
| Mask detected values | Authorization credentials, private key blocks, recognized API key formats, email addresses |
| Suggest a change | IP addresses, user directories, hostnames, phone numbers, identifiers |
| Keep unless the user selects a change | Times, status codes, quantities, prices, error codes, source line numbers |

Match sensitive JSON keys such as `password` and `access_token` case-insensitively across common naming styles (`snake_case`, `camelCase`, `kebab-case`). Inspect values in nested arrays. Detect IPv4 and IPv6 addresses with a parser. Give the user a way to add a literal value or field name. Do not require a regular expression.

Resolve overlapping findings before replacement. Prefer user-defined rules over automatic rules, then higher-severity detections over suggestions, then longer spans over shorter ones (breaking ties by earliest start offset). For example, mask a complete credential once and do not expose part of it through a second rule.

Keep one session-sticky replacement map across all inputs until the user selects **Clear** or closes the page, so reordering or editing sources does not renumber existing labels. Treat secrets and custom literals case-sensitively so distinct values never collide; normalize email addresses to lowercase when assigning labels. Avoid collisions with placeholder labels already present in any source by skipping taken numbers. Never include the map in the output.

### 2. Remove noise

Apply transformations in a fixed order so cleanup and redaction stay predictable, translating source spans through each step:

1. **Terminal cleanup (on by default for logs and plain text):** Remove ANSI color and control escape sequences. Do not interpret terminal commands.
2. **Optional line filters:** Filter debug lines or strip timestamps when enabled. Show the affected lines before the user copies the output.
3. **Optional repeat collapse:** Compare consecutive post-filter log lines *before* masking so lines differing only by removed ANSI codes or stripped timestamps collapse, while lines with different unstripped timestamps, request IDs, or error details remain separate. Preserve order and append `  [N occurrences]` to the surviving line.
4. **Redaction:** Apply resolved replacements using the session replacement map.
5. **Optional compact JSON:** Remove whitespace outside strings without changing large integers, duplicate keys, escapes, or decimal notation.

Keep stack frames and code intact. Do not infer which lines caused an error.

### 3. Combine inputs

Support pasted text and selected UTF-8 text files. Start with logs, JSON, source code, Markdown, and plain text. Let the user rename, reorder, remove, and exclude sources.

For a single input, keep the original format without a heading or fence by default. For several inputs, offer **Markdown** (default) and **Plain text**:

- **Markdown:** Use a `## <Source name>` heading and a code fence longer than any fence in the source, with a language tag matching the detected format.
- **Plain text:** Use a plain section heading (for example, `=== <Source name> ===`) and raw content with no code fences.

Strip directory prefixes to basenames on file import so absolute paths are never included. Run source names through the same detection and masking rules as source content.

Skip binary or invalid UTF-8 files and report each omission. Warn before including environment files or key files. Defer folder import and repository rules until the single-file workflow passes usability tests.

## Processing and privacy

Use Vite, TypeScript, and browser APIs. Keep the project self-contained in this repository with a static build and no application server. Use Vitest for pure functions and Playwright for browser tests.

| Module | Responsibility |
|---|---|
| Input | Read files, assign stable IDs, detect formats, preserve original text |
| Detection | Find sensitive spans in original text, decoded JSON strings, and source names |
| Review | Resolve overlaps and record value- and rule-level user decisions |
| Transformation | Run cleanup, span translation, replacements, and optional formatting |
| Output | Assemble sections, recheck final text, and provide the exact copy buffer |
| Worker | Process large inputs, report progress, and discard obsolete work by revision ID |

Keep source positions tied to an input revision. Invalidate the result when the user changes a source or rule. Disable copy while the current revision is incomplete. Recheck the final assembled output (including headings) for newly surfaced or unmasked secrets; ignore the tool's own generated placeholder labels, distinguish findings the user explicitly kept from unresolved findings, and explain each unresolved finding. Never send the output to an agent automatically.

For JSON, use a lightweight RFC 8259 scanner/CST parser that records exact source positions rather than round-tripping through `JSON.parse` and `JSON.stringify`. Match decoded string values and sensitive keys, then replace the corresponding source spans with properly JSON-escaped strings. If a masked JSON value is a number or boolean, wrap the replacement label in quotes so the output stays valid JSON, and flag the type change in the review bar. If JSON is invalid, identify it as plain text and explain which JSON-aware checks are unavailable.

For large inputs and outputs (above a preview threshold such as 256 KiB), render bounded or virtualized views in both the left and right panes while keeping the full source in memory and copying the complete output buffer.

Bundle scripts, styles, fonts, and workers with the site. Use no analytics, remote logging, third-party scripts, or automatic model downloads. Keep user input out of URLs, browser storage, console output, and crash reports. Render untrusted input as text. Enforce a strict Content Security Policy in the production build (`default-src 'self'; connect-src 'none'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'`, with no inline scripts or `eval`). Verify network behavior in the production build.

**Clear** removes sources, findings, history, replacement maps, and worker references. It cannot erase the operating system clipboard or guarantee physical memory erasure. Explain this in the user guide.

## Build order

| Stage | Deliverable | Exit test |
|---|---|---|
| 1. Paste and copy | Design tokens, two panes, example, original text, output, clear | An unchanged input copies exactly, including whitespace |
| 2. Redaction | Local rules, manual selection, session-sticky labels, review | Cross-input masking passes on the payment example and labels stay stable on reorder |
| 3. Cleanup | Terminal cleanup, repeat counts, optional filters, undo | The full payment example passes with repeat counts, and two different errors remain distinct after masking |
| 4. Assembly | File drop, source list, ordering, Markdown and plain text | Excluded sources, absolute paths, and sensitive filenames do not appear in output |
| 5. Verification | Worker, bounded input/output views, browser tests, benchmarks | Copy includes text outside the visible preview and excludes stale results |
| 6. Release | Static hosting, screenshot, example, user guide | A new user can complete the payment example without assistance |

For the first working build, implement stages 1 and 2 with pasted text only. Use a second paste to prove that the replacement map works across inputs. Add file handling after that test passes.

## Test plan

Use synthetic data. Do not collect production logs from users.

- Test repeated values, overlapping detections, literal placeholder strings (`EMAIL_1` already in input), multiline keys, escaped JSON, non-string JSON replacements (number/boolean → quoted string), sensitive filenames, Unicode, CRLF, and malformed input.
- Test negative cases. Keep version numbers, timestamps, public code examples, and short numeric values intact unless a rule applies. Verify the final recheck ignores generated labels and distinguishes kept findings from unresolved ones.
- Test hostile HTML, terminal control sequences, and Markdown fences. Verify that no input executes.
- Test fast consecutive pastes, pastes inside secondary inputs (rename/custom mask), changes during processing, cancellation, and clear during a scan.
- Test in Chromium, Firefox, and WebKit. Include a narrow screen and keyboard-only operation.
- Block network requests after the page loads. Run the complete paste, review, and copy workflow. Inspect browser storage and the URL.
- Measure 100 KiB, 1 MiB, 10 MiB, and 50 MiB samples. Include a long single line and many small files. Record time to first output, total time, longest UI task, and peak memory where available.

Initial targets for a reference laptop are 150 ms for 100 KiB and 1 second for 1 MiB. These are targets. Publish measurements only after a repeatable test. Never truncate output silently to meet a target.

## Decide what to add next

Ask five developers to use the synthetic example. Observe the first action, the time to copy, and any missed findings. Ask them to explain what the recipient can still see. If fewer than four complete the task without help, revise the workflow before adding features.

- Add folder selection if users repeatedly add related files. Show a file list before inclusion. Respect ignore rules and exclude dependencies by default.
- Add a local tokenizer if users need a budget. Identify the tokenizer and label the count as an estimate for other models.
- Consider an optional local entity model for names and addresses. Compare it with the rules on a labeled test set. Measure missed values, false alarms, download size, memory, and time. Show the download size before installation. Keep model results as suggestions.
- Defer accounts, cloud storage, remote AI calls, automatic summaries, agent integrations, and browser extensions.

## Research notes

These products establish useful reference points. The project hypothesis is that a mixed debugging example is useful enough to justify a separate browser tab.

- [Repomix security](https://repomix.com/guide/security) describes repository packaging and checks for sensitive files. Start with selected snippets and logs.
- [Data Sanitizer](https://chromewebstore.google.com/detail/data-sanitizer-%E2%80%94-redact-l/ejcebfipklopomlfmjllegiapddaklee?hl=en) describes consistent replacements in logs. Test the same behavior across JSON, logs, and code.
- [InputKit component library](https://enisn-projects.io/docs/en/inputkit/latest) uses a similar name. Use a descriptive page title.
- [MDN web workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) and [Content Security Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src) provide browser implementation guidance.
- [Transformers.js](https://huggingface.co/docs/transformers.js/en/index) supports local browser inference. Evaluate it only after the rules have a measured baseline.