# Input Kit · Release 2

Use a chat-only AI assistant as a coding agent, with a redaction gate on every message.

**Product plan · Draft 2 · 20 December 2026**

## Product decision

Some developers can use only a chat assistant at work (for example, Gemini Enterprise). The chat can think, but it cannot read the repository, search, or change files. A coding agent such as Copilot has a model and a harness. The model decides. The harness reads files, searches, and writes edits.

Release 2 makes Input Kit the harness. The chat stays the model. The developer moves text between them with the clipboard.

Input Kit does not decide anything. It does not run a local model. It gives the chat a short command protocol. Then it parses the reply and does what the reply asks, with fixed, testable rules. Every outgoing byte still goes through the Release 1 pipeline. Input Kit writes to disk only when the developer selects **Apply**.

Release 1 behavior does not change when no folder is open.

### Your words, in technical terms

| What you said | Technical term | What it means in this plan |
|---|---|---|
| "The loop Copilot gives you" | Agent loop / tool-use loop | Read → ask → act → observe, repeated until the task is done |
| "Input Kit as the hands" | Harness / tool executor | Deterministic code that carries out commands the model emits |
| "Pick the files smartly" | Context selection / retrieval | Choose the smallest set of files that lets the model work |
| "Ask for more files" | Tool call protocol | Fixed reply lines such as `@@NEED path` that Input Kit parses |
| "Unmask the reply" | Re-identification / reverse substitution | Replace labels such as `EMAIL_1` with the real value, locally, before writing to disk |
| "Remember labels between days" | Persistent pseudonymization map | **Rejected.** Labels live in tab memory only |
| "Only send what changed" | Delta context / incremental context | Follow-up messages carry diffs and results, not full files |
| "Frictionless" | Fewer human actions per round trip | Target: 4 actions per round trip with clipboard watch on |

## Locked decisions

These come from the discussion before this plan. Do not reopen them without a new reason.

1. **Memory only.** No IndexedDB, localStorage, sessionStorage, cookies, Cache Storage, or OPFS in production. No saved directory handles. Clear and tab close remove everything.
2. **Chromium only for the relay features.** Detect `showDirectoryPicker`. Hide the relay controls in other browsers. Release 1 features keep working in Firefox and WebKit.
3. **No local model, no extension, no bookmarklet.** Input Kit never touches the chat page.
4. **The model decides, Input Kit executes.** All parsing and matching rules are fixed and deterministic. No fuzzy edit matching.
5. **Explicit writes only.** Input Kit writes a file only after the developer selects **Apply**, with the diff on screen.

## Prior art

| Tool | What it does | Gap for this use |
|---|---|---|
| [Repo Prompt](https://repoprompt.com) | File tree → copy prompt with an XML diff format → paste reply → diff review → accept | Native macOS app. No redaction gate |
| [Aider](https://aider.chat) copy-paste mode | `/copy-context` copies repo map and files. `/paste` applies SEARCH/REPLACE edits | Needs Python and a terminal. No redaction gate |
| [Repomix](https://repomix.com) | Packs a repository into one prompt, with a secret scan and signature compression | Outbound only. Node CLI |
| Browser packers (FileConcat, "Your Source to Prompt") | Folder drop, checkboxes, token count, in the browser | Outbound only. No redaction, no apply |

Input Kit combines a browser-only tool, no install, a redaction gate, and a return path. No listed tool does all four.

Borrowed ideas: SEARCH/REPLACE edit blocks and the repository map (Aider), diff review before accept (Repo Prompt), signature-only context (Repomix).

## Round trip

### Target flow (watch and auto-copy enabled, scope approved)

1. In the chat, select the copy control on the Input Kit block.
2. Switch to Input Kit. Input Kit reads the reply, attaches requested files, and runs the pipeline. If the auto-copy gate passes, it copies the next message.
3. Switch to the chat.
4. Paste and send.

That is 4 human actions. Without clipboard watch, the developer pastes in Input Kit (`Ctrl+V` anywhere outside an editor) and presses `Ctrl+Enter` to copy. That is 6 actions.

```mermaid
sequenceDiagram
  participant D as Developer
  participant K as Input Kit
  participant F as Folder (disk)
  participant G as Chat assistant
  D->>K: Open folder, type task, check files
  K->>F: Read checked files (read-only)
  K->>K: Redact → assemble message (turn 1)
  D->>G: Paste message
  G-->>D: Reply block (@@NEED, @@SEARCH, @@EDIT)
  D->>K: Copy reply, switch tab
  K->>F: Read requested files, run search
  K->>K: Redact → compose turn 2 → auto-copy gate
  K-->>D: "Turn 2 message copied"
  D->>G: Paste message
  G-->>D: Reply with @@EDIT blocks
  D->>K: Copy reply, switch tab
  K->>K: Match → verify spans → restore → diff
  D->>K: Review diff, select Apply
  K->>F: Write files (readwrite permission on first Apply)
  D->>D: Run tests, paste output into Input Kit
  K->>K: Compose turn 3: edit results + changed files + test output
```

### Example turn 1 message (abbreviated)

````markdown
# Input Kit · session K7F2 · turn 1

## Instructions
You work with a local tool named Input Kit. You cannot see the repository. …(protocol v1)…

## Task
Refresh fails after the token expires. Find the cause and fix it.

## Repository map
```text
src/auth/session.ts   export async function refreshSession(token: string): Promise<Session>
src/auth/store.ts     export class SessionStore
src/api/client.ts     export function createClient(baseUrl: string): Client
… 212 more files
```

## src/auth/session.ts
```ts
const API_KEY = 'API_KEY_1';
…
```
````

### Example reply

`````text
````input-kit
INPUT-KIT/1 session=K7F2 turn=1
@@NEED src/api/client.ts:40-120
@@SEARCH refreshToken
@@EDIT src/auth/session.ts
<<<<<<< SEARCH
  if (expiresAt < Date.now()) {
    return null;
  }
=======
  if (expiresAt < Date.now()) {
    return refreshSession(token);
  }
>>>>>>> REPLACE
@@NOTE Run npm test -- session and send the output.
````
`````

## Protocol v1

The protocol is plain text. It must work if the developer uses the chat's per-block copy control (raw Markdown) or the full-response copy control. It must not depend on Markdown rendering.

### Outgoing message structure

| Section | Turn 1 | Later turns | Rendering |
|---|---|---|---|
| Title line `# Input Kit · session <ID> · turn <N>` | Yes | Yes | Prose |
| Instructions (full protocol, or a one-line reference in Gem mode) | Yes | Short reminder | Prose |
| Task | Yes | Only when edited | Prose |
| Repository map | Yes | Only additions and removals | Fenced `text` |
| Files and line ranges | Checked files | Requested and changed files | Fenced, language tag from extension |
| Results | No | NEED, SEARCH, LIST, and EDIT results | Fenced `text` |
| Notes (test output and other pasted text) | Optional | Optional | Fenced, detected format |

- The session ID is 4 characters from `crypto.getRandomValues` (base32, no ambiguous characters). It is a correlation ID, not a secret.
- The turn number goes up by 1 when Input Kit accepts a reply for the current turn.
- Line numbers in Input Kit messages refer to the redacted text. They are the same as disk line numbers unless a masked value spans more than one line. The guide must say this.

### Reply grammar

```text
reply      = [prose] [fence-open] header LF *command [fence-close] [prose]
fence-open = 3*"`" ["input-kit" / "inputkit"] LF        ; optional
header     = "INPUT-KIT/1" SP "session=" ID SP "turn=" 1*DIGIT
command    = need / search / list / edit / create / note / done
need       = "@@NEED" SP path [":" start "-" end] LF
search     = "@@SEARCH" SP literal LF                  ; literal text, not a regular expression
list       = "@@LIST" SP dir-path LF
edit       = "@@EDIT" SP path LF
             "<<<<<<< SEARCH" LF *line "=======" LF *line ">>>>>>> REPLACE" LF
create     = "@@CREATE" SP path LF
             "<<<<<<< CONTENT" LF *line ">>>>>>> END" LF
note       = "@@NOTE" SP text LF
done       = "@@DONE" LF
```

### Parser rules

- Use a line-based state machine. Do not use one large regular expression.
- Command names are a fixed set. Accept them in any letter case, with or without a space after `@@`. A line such as `@@ -1,3 +1,4 @@` is not a command.
- Inside SEARCH, REPLACE, and CONTENT bodies, treat every line as opaque content. Markers must be complete lines. Allow trailing whitespace on marker lines.
- Strip the outer fence only when it opens before the header and its closer matches the opener length. Do not strip any other fence.
- Normalize CRLF to LF for parsing. Keep body text exactly as written.
- A body without its closing marker is **incomplete**. Report "The reply ends inside an edit block" and do not apply it. This catches truncated replies.
- The header is optional for a manual paste (show a warning). The header is mandatory for clipboard watch.
- Header with a different session ID: reject with "This reply belongs to another session." Header with an older turn: warn "This reply is for turn 2. The current turn is 3." and let the developer continue.
- If there are no commands, show "No Input Kit commands in this reply." Keep the workspace unchanged.
- Cap the reply at 2 MiB, 200 commands, and 100 edit blocks. Report anything over a cap. Never truncate silently.

### Path rules

All paths come from untrusted text. Resolve them only through directory handles from the opened folder. Never build a path string for the file system.

1. Trim whitespace, backticks, and quotes. Change `\` to `/`. Remove a leading `./`. Remove a trailing ` (lines a-b)` if the model copied a heading.
2. Normalize to Unicode NFC.
3. Reject empty paths, absolute paths, drive letters (`C:`), UNC paths (`//host`), `~`, `..` segments, NUL, and control characters.
4. Look up an exact match in the index. If there is none, suggest one unique case-insensitive match for manual selection. If there is still none, report "Not found" with the 3 closest paths (edit distance) so the model can correct itself.
5. Never read or write a path that the default ignore list, `.gitignore`, or the sensitive-file list excludes, unless the developer checked it by hand in the tree.

### Edit matching (deterministic tiers)

Match masked SEARCH first. Restore eligible REPLACE spans only after the release gates pass. Normalize EOL to LF on both sides.

1. **Exact.** SEARCH occurs exactly once in the shared masked text. Verify the corresponding disk bytes.
2. **Trailing whitespace.** Same, with trailing whitespace ignored on each line.
3. **Uniform indentation.** All SEARCH lines differ from one disk region by the same leading whitespace. Re-indent REPLACE by the same amount.
4. **Fail.** Report "SEARCH text not found" or "SEARCH text matches 2 places." Include a redacted excerpt of the closest region (best line-overlap window) in the next message. This excerpt is for reporting only. Never apply a closest match.

More rules:

- Apply blocks for one file in reply order, each against the result of the previous block. A block that overlaps an earlier block fails.
- An empty SEARCH on an existing file fails. Use `@@CREATE` for new files.
- **Atomic per file.** If any block for a file fails, Input Kit does not change that file. Other files are independent. Offer "Apply matched blocks only" as an explicit secondary action.
- Reject `@@CREATE` for a path that exists. Reject CREATE content that has lazy placeholders (for example `// ... existing code ...` or `# rest unchanged`) on a line of its own.
- Deletions and renames are out of scope. Show them as manual steps if the model asks.

## Unmasking

### Label ledger

The Release 1 replacement map holds `prefix:lookupKey → label`. It cannot reverse all labels exactly: emails, hostnames, and IP addresses use lowercase lookup keys, and masked JSON numbers and booleans get quotes. Release 2 adds an in-memory **label ledger**. It holds the same sensitive values that the map and the Input pane already hold.

```ts
interface LedgerEntry {
  label: string;                    // EMAIL_1, or a custom label
  category: FindingCategory;
  severity: FindingSeverity;
  spellings: Map<string, {          // exact original text → where it came from
    count: number;
    contexts: Set<'raw' | 'json-string' | 'json-typed'>;
    valueType?: 'number' | 'boolean';
  }>;
}
```

- Build and extend the ledger from each pipeline result: `resolvedFindings` with `replacementLabel`, `matchValue`, `jsonInfo`, and `jsonTypeChanged`. Only add to it. Do not remove entries when sources go away.
- Clear removes the ledger.

### Substitution rules

1. Match only labels that are in the ledger, at token boundaries (`(?<![A-Za-z0-9_])LABEL(?![A-Za-z0-9_])`). Sort the labels longest first.
2. In a `.json` target, a quoted label `"LABEL"` whose ledger entry is `json-typed` becomes the raw lexeme (`12345`, `true`) without quotes.
3. A label inside a JSON string in a `.json` target gets JSON escaping (`escapeJsonStringContent`).
4. A label with more than one spelling (for example `Maya@x.com` and `maya@x.com`) uses the spelling that already occurs in the target file. If neither or both occur, mark it **ambiguous** and ask for a choice in the diff.
5. If the label text also occurs literally in the target file on disk (for example, a code constant named `HOST_2`), mark it **ambiguous in this file**. Do not unmask it until the developer chooses.
6. Leave labels that are not in the ledger (for example a made-up `EMAIL_9`) unchanged. Flag them in gold as "Unknown label."
7. In relay sessions, custom labels must match `^[A-Z][A-Z0-9_]{1,40}$`. Reject duplicate and reserved names. Keep prior names bound to their original turn. Without this rule, a custom label such as `port` would replace every `port` token in code.

### Where unmasked text can go

- To disk, after **Apply**.
- On screen, in the diff view.
- To the clipboard, only through **Copy file with real values** after a denied write permission. This is an explicit action with that exact label.
- Never into an outgoing message. Follow-up messages read files from disk again and redact them again, so applied real values become labels again automatically.

## Security model

### Threats and mitigations

| Threat | Mitigation |
|---|---|
| Secrets or PII leave the machine | Every outgoing section is a pipeline source. "Redact whole, then slice" (see Architecture). Final recheck on the assembled message. Auto-copy gate |
| Prompt injection in repository content or logs makes the model request `.env` or keys | Deny-list and `.gitignore` enforced on NEED and SEARCH. Sensitive files appear in the tree only, in gold, and need a manual check. Caps per reply: 20 files and 512 KiB unless the developer confirms |
| Path traversal through reply paths | Handle-only resolution. Reject absolute paths, `..`, drive letters, and UNC paths (see Path rules) |
| Malicious or careless edits | Diff before Apply. No Apply all for files the model has not seen this session. Gold flags (see below). No writes to `.git/` or sensitive files |
| An edit moves a secret to a new place (for example, logs it) | Block secret relocation under the release gates below, even if the count stays the same |
| ReDoS from model-provided patterns | SEARCH is literal only. Case-insensitive search uses an escaped literal |
| Clipboard watch reads unrelated sensitive text (for example a password) | Off by default. Read only on focus. Check the first 2 KiB for the envelope header and session ID. Drop anything else at once. Never store it, display it, or log it. Compare a hash to skip the same content twice |
| Clickjacking or framing delegates clipboard permission | Frame guard: if `window.top !== window.self`, disable the relay features and show a notice |
| Shared GitHub Pages origin (`dante-e.github.io`) | Clipboard-read permission applies to the whole origin, which includes other Pages projects. Before you enable clipboard watch on the live site, move to a dedicated origin or run locally (see Open decisions) |
| Compromised deploy | Memory-only limits exposure to the current tab. Pin GitHub Actions to commit SHAs. Keep zero runtime dependencies |
| Disk corruption or a lost edit | Snapshot before the first write in the session. Stale check before write and revert. Chromium writes through a swap file and replaces the target on close. Read back and compare the hash after each write |
| Script injection in the UI | Keep `textContent`-only rendering. Add Trusted Types enforcement (below) |

### Edit risk flags (gold, text label, no icons)

- Added line has a URL whose host does not occur anywhere in the indexed repository.
- Added line has a process or eval primitive: `eval(`, `new Function(`, `child_process`, `exec(`, `subprocess`, `os.system`, `Invoke-Expression`, `curl `, `wget `.
- High-impact path: `.github/workflows/*`, CI configuration, `Dockerfile`, lockfiles, `package.json` `scripts`, `.npmrc`.
- The file was not shared in this session (the model wrote the edit without seeing the file).
- Ambiguous or unknown label (see Unmasking).

Ambiguous and unknown labels block Apply until resolved. Other flags require review. They remove the file from **Apply all** and need a per-file Apply.

### CSP and hardening changes

- Keep the Release 1 CSP. Add `require-trusted-types-for 'script'; trusted-types input-kit-worker`. Create one Trusted Types policy that accepts only the exact worker asset URLs from the build. `new Worker(url)` is a Trusted Types sink. Verify that no build output uses another sink.
- The File System Access API and the Clipboard API do not need CSP changes. `connect-src 'none'` stays.
- Permissions: open the folder with `mode: 'read'`. Ask for `readwrite` on the first Apply only (least privilege). If a call fails with `NotAllowedError`, ask again on the next click.
- `showDirectoryPicker({ id: 'input-kit-folder' })` lets Chromium open the picker at the last location. Chromium stores that location in its own profile. Input Kit stores nothing. The guide must say this.
- The page cannot revoke a folder permission. Clear drops all handles, which ends access from the page. Chromium can retain permissions. Explain how to revoke them in site settings. The guide must say this.

### Release gates for the complete loop

These checks take precedence over all examples and milestone summaries. Treat repository text, chat replies and clipboard text as untrusted input. A clean scan cannot prove that a message contains no confidential data.

1. **Bind each request to a turn.** Record the folder generation, chat ID, expected turn, pipeline revision and approved source versions. Accept one complete envelope per turn. Reject stale, duplicate, nested, truncated and mixed envelopes before any file operation. A manual reply without a header opens a preview only. Require confirmation to bind it to the current turn. Never execute commands found inside file bodies or notes.
2. **Keep file identity separate from display text.** Assign opaque IDs to indexed handles. Use those IDs in requests when masking changes a path. Never reverse a masked path by string substitution. Reject ambiguous Unicode or case mappings, control characters, device names, alternate streams and trailing dots or spaces. Recheck the root, handle identity and exclusions before each operation. Never let manual inclusion grant write access to a protected file.
3. **Restrict reverse substitution.** Match SEARCH against the exact masked version shared for that turn. Map the unique span back to original bytes through the transformation spans. Verify the original before writing. Restore only intact labels from that span in the same file and syntactic context. Block new, moved or duplicated secret references, including equal-count moves into logs. If context cannot be verified, require a manual edit in the external editor. CREATE has no source span. Never expand a label there. Whitespace matches require separate diff approval. Never use them for automatic restoration.
4. **Protect the working tree.** Re-read bytes after permission prompts. Compare with the reviewed snapshot even when size and timestamp match. Serialize writes per handle. Reject mixed line endings or unsupported encodings for Apply. Compare the result after close. On failure, report each file as unchanged, verified or uncertain. Stop the batch on uncertainty. Never retry a write automatically. Revert requires the verified post-write bytes. A partial selection needs a new complete preview. Browser checks cannot eliminate races with external editors. Keep CREATE preview-only until exclusive creation without overwriting a concurrent file is demonstrated. Do not simulate it with a check followed by creation.
5. **Separate review from clipboard access.** A focus read obtains the full clipboard string before the header check. Discard unrelated text immediately. Do not promise a bounded read. Cancel pending auto-copy on blur, a new reply, changed clipboard text, failed permission, changed rules or Clear. Check again immediately before copying. Clipboard checks and writes are separate operations. A race remains. Keep manual Copy as the default. Explain clipboard history and sync. Record a copied baseline only after a successful write. Offer Retry for a missed paste.
6. **End a session safely.** On Clear or folder change, invalidate the generation before cancelling workers and queued operations. Abort open writes where possible. If close has started, report its outcome without restoring old workspace data. Drop handles, snapshots, excerpts, ledger, caches, timers and listeners. Clear cannot undo disk writes, clear OS history or guarantee physical erasure of memory.

### Required failure tests

- Use synthetic canaries in paths, map entries, old diff lines, JSON strings and raw logs. Check the exact copied text, status messages, exception paths and browser storage. Verify that a new file with no detector hits still stops automatic copy.
- Replay a reply after Clear and after a folder switch. Delay permission, worker and clipboard promises independently. Confirm that stale completions cannot copy, start a write or repopulate the workspace.
- Move one masked value from a configuration assignment to a log call without changing its count. Try a label from a different file and a previous turn. All three must fail before a writable stream opens.
- Change bytes without changing file size or timestamp. Simulate a failed close, a failed readback and a concurrent CREATE. Verify the disk result and the recovery text. Repeat the permission and external-editor cases on a disposable real Chromium folder before release. OPFS tests alone do not cover them.

## Architecture

### Principles

1. **One pipeline.** The relay layer only produces sources and consumes replies. It never redacts by itself. The `WorkspaceStore` pipeline and its session map stay the single source of truth for labels.
2. **Redact whole, then slice.** A file source always holds the full file. The pipeline redacts it in its real format (JSON CST for `.json`). After redaction, a *view* selects line ranges or a diff. This keeps key-based JSON masking for snippets and diffs.
3. **No cleanup on repository text.** Sources with origin `repo` or `relay` skip ANSI removal, line filters, repeat collapse, and compact JSON. The model must see the disk text, apart from labels, or SEARCH blocks fail.
4. **Repository files are read-only in Input Kit.** The developer edits in their editor. Input Kit reloads changed files on window focus.
5. **Workers for heavy work.** A repo worker indexes, reads, searches, and diffs. The pipeline worker stays as it is. Chromium can structured-clone directory and file handles into a worker.

### Modules

| Module | Responsibility |
|---|---|
| `src/relay/types.ts` | Relay contracts: index entries, commands, edit results, ledger |
| `src/relay/repo/fs-access.ts` | Picker, permission requests, handle walk (main thread) |
| `src/relay/repo/ignore.ts` | Default excludes and a `.gitignore` matcher (negation, directory-only, anchors, `**`) |
| `src/relay/repo/repo.worker.ts` | Scan, read, hash, content cache, literal search, symbol outline, import graph, Myers diff |
| `src/relay/repo/symbols.ts` | Line-regex outlines for TS/JS, Python, Go, Rust, Java, C# |
| `src/relay/repo/imports.ts` | Relative import resolution for TS/JS and Python |
| `src/relay/repo/suggest.ts` | Task-term matching, import neighbors, stack-trace paths |
| `src/relay/protocol/preamble.ts` | Versioned instruction text (full and Gem forms) |
| `src/relay/protocol/parse-reply.ts` | Tolerant line-based reply parser |
| `src/relay/protocol/paths.ts` | Path sanitization and lookup |
| `src/relay/edits/match.ts` | Tiered SEARCH matching and atomic per-file plans |
| `src/relay/edits/diff.ts` | Myers line diff, unified hunks with 3 context lines |
| `src/relay/edits/apply.ts` | Writes, EOL/BOM/final-newline preservation, snapshots, revert, stale checks |
| `src/relay/edits/flags.ts` | Edit risk flags |
| `src/relay/unmask.ts` | Ledger build and substitution |
| `src/relay/composer.ts` | Build the source list for each turn, including deltas |
| `src/relay/gate.ts` | Auto-copy gate |
| `src/relay/clipboard-watch.ts` | Focus-time clipboard read and envelope check |
| `src/state/relay-store.ts` | Relay state. Uses a narrow `WorkspaceStore` API |
| `src/ui/repo-tree.ts` | Virtualized file tree rail |
| `src/ui/reply-view.ts` | Parsed reply, diffs, Apply and Revert |

```mermaid
flowchart LR
  subgraph Main["Main thread"]
    UI["UI components"] --> RS["RelayStore"]
    RS --> WS["WorkspaceStore"]
    RS --> FSA["fs-access (picker, permissions, writes)"]
  end
  subgraph W1["Pipeline worker (Release 1)"]
    P["detect → review → transform → assemble → recheck"]
  end
  subgraph W2["Repo worker (new)"]
    IDX["index + cache"] --> SR["search"]
    IDX --> MAP["symbols + imports"]
    IDX --> DF["diff"]
  end
  WS <--> P
  RS <--> IDX
```

### Data model changes (`src/core/types.ts`)

```ts
export type SourceOrigin = 'paste' | 'file' | 'example' | 'repo' | 'relay';

export type SourceView =
  | { kind: 'full' }
  | { kind: 'lines'; ranges: ReadonlyArray<{ start: number; end: number }> }
  | { kind: 'diff'; baselineRedacted: string };

export interface RelaySourceInfo {
  role: 'instructions' | 'task' | 'map' | 'file' | 'results' | 'notes';
  /** Repository-relative path, '/'-separated, NFC. Never includes the root folder name. */
  path?: string;
  view: SourceView;
  /** Fence language tag from the file extension (ts, py, go, …) */
  languageHint?: string;
  /** Render as a heading and prose without a code fence (instructions, task) */
  prose?: boolean;
  diskVersion?: { size: number; lastModified: number; sha256: string };
}

export interface SourceItem {
  // …Release 1 fields…
  origin: SourceOrigin;
  relay?: RelaySourceInfo;
}
```

Required changes in the Release 1 modules:

| File | Change |
|---|---|
| `input.ts` | `createSource` keeps repository paths for `repo` origin (`sanitizeRepoPath`, not `stripToBasename`). Run the sensitive-file check on the basename |
| `transformation.ts` | Skip cleanup steps 1–3 and compact JSON for `repo` and `relay` origins |
| `output.ts` | Apply `view` after transformation. Use `languageHint` for the fence. Render `prose` sources without a fence. Remap highlights for sliced and diff views |
| `store.ts` | Add `replaceRelaySources(next, undoLabel)`, `setTaskText`, and `onClear` hooks. Disable rename for `repo` sources. Force Markdown output while a folder is open |
| `pipeline.ts` | Per-source detection cache (see Speed) |
| `review.ts` | No change. Its collision avoidance and sticky map already cover cross-turn labels |

### Turn composition and deltas

- When the developer copies the message for turn N, mark each included file version as **sent**. Store the redacted text of that version as the baseline, in memory.
- Turn N+1 includes:
  - Results of NEED, SEARCH, and LIST (as file sources with `lines` views, or a results source).
  - Edit results: "Applied src/a.ts (2 blocks)." or "Failed src/b.ts block 2: SEARCH text not found," plus the closest excerpt.
  - Files changed on disk since their baseline, beyond Input Kit's own applied edits, as `diff` views. Compute each diff between **redacted baseline** and **redacted current** text. A diff can then never show a value that the full-file path masks.
  - Notes sources (test output).
- **New chat message** builds a full turn-1 message from the current state: task, map, and every file touched in the session at its current disk version. Use it when the chat runs out of context.

## Context selection (fewer handpicked files)

- **Default excludes:** `.git`, `node_modules`, `dist`, `build`, `out`, `.next`, `.nuxt`, `target`, `vendor`, `.venv`, `venv`, `__pycache__`, `coverage`, `.cache`, `.idea`, `.vs`, plus binary extensions. Prune them before descending.
- **`.gitignore`:** apply the root file, nested files, and `.git/info/exclude`. Ignored files stay hidden behind **Show ignored**.
- **Sensitive files:** reuse `detectSensitiveFilenameWarning`. Show them in gold with the reason. Never include them in the map, search, or NEED results.
- **Task suggestions:** split task words (camelCase, snake_case, kebab-case) and score paths and outline symbols. Show the top results as gold suggestions in the tree, with **Add suggested (N)**.
- **Import neighbors:** when the developer checks a file, suggest its direct imports and importers (TS/JS and Python in Release 2).
- **Stack traces:** in any pasted source, find `path:line[:col]` forms (Node, Python, Java, Go, .NET). Map absolute paths to the index by the longest suffix match. Offer "Add src/x.ts lines 1–80 around line 12."
- **Repository map:** a tree plus one-line outlines of exported symbols. Rank files by inbound import count, closeness to checked files, and task-term hits. Default budget: 4k tokens (estimate). Collapse large directories (`src/legacy/ (214 files)`). The map is a pipeline source, so it is redacted too.

## Clipboard watch and auto-copy

- **Watch clipboard** is a `ctrl-toggle` in the Output header. Off by default. Request access on click. If access fails, keep manual paste available. Its state is text ("Watching clipboard"), not a dot.
- On `focus` and on `visibilitychange` to visible: `readText()` → check the first 2 KiB for `INPUT-KIT/1 session=<current>` → if present, parse; if not, drop the text at once.
- Global paste outside editors checks for the envelope first. A reply goes to the reply parser, not to a new source. This works without clipboard permission.
- **Auto-copy gate.** Input Kit copies the next message automatically only when all of these are true:
  1. The developer enabled auto-copy separately. Output is ready for the current revision. Every included file, range and map entry is within the scope the developer approved for this chat. Stop for review if that scope grows or file bytes change.
  2. The final recheck has 0 unresolved findings.
  3. No undecided suggestion values appear for the first time in this turn. Values that the developer decided earlier do not block.
  4. No sensitive-file source and no partial-JSON notice.
  5. The message is within the token budget.
  6. The reply had no EDIT or CREATE commands. Edits always stop for review, and the developer usually runs tests next.
- When the gate passes, show "Turn 3 message copied" in the Output header for 4 s. The Copy button shows "Copied."
- When the gate stops, show one reason as text, for example "Not copied: 2 new values need review." Do not open popovers automatically.

## Interface

Keep the Release 1 layout, tokens, and density. The relay features add one rail and one Output view. Nothing changes until the developer selects **Folder**.

### Layout

| Area | Change |
|---|---|
| Input header | `Mask` · `Files` · **`Folder`** · `Paste`. After a folder opens, `Folder` shows the folder name (local UI only, never in output) and opens a small popover: Change folder, Close folder |
| Input pane | A **file tree rail** on the left of the editor (default 240 px, 1 px splitter like the main splitter, collapsible). The editor shows the selected tab |
| Tabs | A pinned **Task** tab first (placeholder "Describe the change."). Repository files show the basename, with the parent directory added when names repeat. The title attribute shows the full path. Repository tabs are read-only, with the banner "From folder. Edit this file in your editor. Input Kit reloads it." |
| Output header | Left: `→ Output · Turn 2 · 14.2k tokens ≈`. Right: `Watch clipboard`, `+ Rule`, segmented **`Message | Reply (3)`** when a reply exists, `Copy output`. Hide `MD | TXT` while a folder is open (Markdown is mandatory) |
| Output body (Reply view) | The parsed reply, in reply order. No boxes |
| More menu | Add **Copy Gem instructions** and **New chat message** |

### File tree rail

- Header: filter field ("Filter files"), budget text `12.4k / 100k tokens ≈`, **Add suggested (N)** when there are suggestions.
- Rows (22 px): expand caret for directories, checkbox, name in mono, size in tokens (estimate) right-aligned in `--text-muted`.
- States: checked; gold text for suggested and sensitive rows (with the reason in the title); muted for ignored rows (only with **Show ignored**).
- Virtualized rendering. Only visible rows exist in the DOM.
- Keyboard: arrow keys move, Right and Left expand and collapse, Space checks, Enter selects the tab. `role="tree"`, `treeitem`, `aria-checked`, `aria-expanded`, `aria-setsize`, `aria-posinset`.

### Reply view

- Top: `@@NOTE` lines as plain text in `--text-secondary`.
- Request results: one line per command, for example "Added src/api/client.ts lines 40–120" or "Not found: src/api/clients.ts. Closest: src/api/client.ts."
- Edits: path heading in mono. Status text: Ready · Applied · Failed: SEARCH text not found · Ambiguous: 2 matches · Changed on disk. Unified diff with 3 context lines.
- Diff colors: **neutral, no green or red.** Added lines use `--text-primary` on `--bg-elevated` with a `+` gutter. Removed lines use `--text-muted` with a `−` gutter. Show masked labels in lavender. Reveal an original only on explicit request in the local diff. Hide it again on blur. Flags and ambiguity use gold. Failures use `--danger` text.
- Actions: `Apply all (N)` (primary, excludes flagged files), per-file `Apply`, `Revert` after apply, `Apply matched blocks only` (secondary, only when a file fails partly).

### Interface rules (avoid common AI-tool patterns)

- No chat bubbles, avatars, typing animation, or "assistant" persona.
- No sparkle, wand, robot, or emoji icons. No "AI" badges. Use text labels.
- No gradients, glows, glass effects, or heavy shadows. Use 1 px borders and the existing tokens only.
- No new colors. Two highlight colors stay: lavender for masks, gold for review.
- No decorative dots, no status dots. Use text.
- No cards inside cards, no radius above `--radius-md` (4 px).
- No toasts, spinners, or skeleton shimmer. Use the existing processing text and the 1 px progress bar.
- No modal for the core flow. Use anchored popovers and pane views.
- No onboarding tour. Use one empty-state line and a guide section.
- No automatic action without visible state. Each automatic action shows what it did, in text.
- No marketing copy. Write all UI text in ASD-STE100.

### Keyboard

| Shortcut | Action |
|---|---|
| `Ctrl+V` outside editors | An Input Kit reply goes to the reply parser. Other text keeps the Release 1 behavior |
| `Ctrl+Enter` | Copy output when ready (inside the Task editor too) |
| `Escape` | Release 1 order, then closes the Folder popover |
| No shortcut | Apply and Apply all need a click or Enter on a focused button |

## Speed

### Budgets (reference laptop, production build)

| Operation | Target |
|---|---|
| Folder open → first tree rows | ≤ 300 ms for 5k files (names stream in progressively) |
| Full scan with sizes | ≤ 1.5 s for 10k files (concurrency 32 for `getFile()`) |
| Repository map | ≤ 2 s for 2k source files, in the repo worker, cached by path + `lastModified` + size |
| Literal search | ≤ 100 ms over 50 MiB of cached text |
| Reply parse | ≤ 20 ms for a 100 KiB reply |
| Match + diff per file | ≤ 50 ms for a 5k-line file |
| Paste reply → next message on clipboard | ≤ 500 ms for 5 files / 100 KiB |
| Clipboard watch check | ≤ 30 ms, including the drop for non-envelope text |
| Typing in Task with 300 KiB of files attached | Input latency unchanged from Release 1 (detection cache) |

### Techniques

- **Per-source detection cache.** Key raw findings by `(source id, content hash, rules hash)`. Label assignment stays per run, so labels stay correct. Bound the cache to 64 MiB (LRU). Keep it in the pipeline worker and in the synchronous path. `terminateAndReset` and Clear remove it.
- **Content cache** in the repo worker: up to 64 MiB of text, LRU. Above that, read on demand.
- **Hashing:** SHA-256 through `crypto.subtle.digest`, in the worker.
- **Cap the scan** at 50,000 entries. Then show "Stopped after 50,000 entries. Open a subfolder." Never cut silently.
- **Files over 1 MiB** stay out of the map and search. A NEED for one sends the requested lines in text mode with a notice. The gate then stops for review.
- **Change detection:** use `FileSystemObserver` when it is available (feature-detect). Otherwise check `lastModified` and size again on window focus.

## Build order

| Stage | Deliverable | Exit test |
|---|---|---|
| 0. Foundations | Spike: OPFS handles behind a stubbed picker in Playwright, handles in a worker, `createWritable` on OPFS. Type changes, cleanup bypass, `languageHint`, `prose` rendering, views in `output.ts`, detection cache, Trusted Types, frame guard, pinned Actions | All Release 1 tests pass in 3 browsers. A `repo` source with `compactJson` on comes out byte-identical apart from labels. A `lines` view of a JSON file still masks a `password` value |
| 1. Folder and context | Picker, scan, ignore rules, virtualized tree, Task tab, budget, read-only repo tabs, reload on focus, suggestions (task terms, imports), repository map | A 10k-file fixture meets the scan budgets. `.env` and ignored files never appear in output. The root folder name never appears in output |
| 2. Protocol and requests | Preamble (full and Gem), title line, reply parser, path rules, NEED/SEARCH/LIST handling, global-paste envelope detection, turn counter | A corpus of 40 replies parses as specified (fenced, unfenced, prose around the block, CRLF, nested fences, truncated, wrong session). Traversal paths are all rejected |
| 3. Edits | Ledger, unmask, tiered matching, Myers diff, reply view, Apply/Revert, snapshots, stale checks, EOL/BOM handling, risk flags, CREATE | Masked-secret round trip: the file on disk is byte-identical to a hand-edited reference. A failed block leaves its file unchanged. Typed JSON values come back without quotes |
| 4. Fewer actions | Sent baselines, delta follow-ups (diff after redaction), edit results, stack-trace pull-in, clipboard watch, auto-copy gate, New chat message, `Ctrl+Enter` | A repeat request within approved scope runs with 4 actions per round trip in E2E. The gate stops on a new suggestion value and passes when only earlier-decided values remain |
| 5. Verification and release | E2E (Chromium relay suite, plus 3-browser non-regression), benchmarks, guide and README in ASD-STE100, protocol trial with Gemini Enterprise | Trial targets met (see Test plan). Zero network in the full loop. Production storage is empty after the full loop |

Build Stages 0–2 first and use them for real work. They remove most of the handpicking even before edits work.

## Test plan

Use synthetic repositories and data only.

### Unit (Vitest)

- `ignore.ts`: the gitignore cases (negation, directory-only, anchored, `**`, escaped `#` and `!`, nested files).
- `paths.ts`: `..`, absolute, `C:`, `//host`, `~`, URL-encoded segments, NFC vs NFD, case-insensitive duplicates, trailing heading text.
- `parse-reply.ts`: the reply corpus from Stage 2, plus fuzzing (random line drops, duplicated markers, CRLF mixes). The parser must never throw.
- `match.ts`: each tier, uniqueness, overlap, atomic per-file behavior, empty SEARCH, indentation re-flow.
- `diff.ts`: Myers diff against known outputs. Large equal regions. A 5k-line performance guard.
- `unmask.ts`: typed JSON, JSON escaping, spelling variants, custom labels, unknown labels, label text already in the target file, longest-first overlap (`HOST_1` vs `HOST_12`).
- `composer.ts`: deltas, sent baselines, New chat message, map additions and removals.
- `gate.ts`: each condition alone.
- `output.ts`: `lines` and `diff` views keep highlights aligned. Prose sources. The preamble passes the final recheck with 0 findings.
- Detection noise audit: run detection on 3 open-source repositories. Record suggestion counts per 1k lines. Add exclusions for frequent false positives in code (for example `ISO-8601` as an identifier) before you enable the gate.

### End-to-end (Playwright)

- Relay suite in Chromium only (`test.skip` elsewhere). Stub `window.showDirectoryPicker` with `page.addInitScript` so it returns an OPFS directory with fixture files. There are no test hooks in production code.
- Clipboard: reuse the clipboard spy and dispatch `focus`.
- Scenarios: open → check → copy → approve scope → reply with NEED inside scope → auto-copy; EDIT with a masked secret → Apply → disk bytes; failed block → follow-up includes the excerpt; Revert; stale file; sensitive NEED rejected; framed page disables the relay features.
- Privacy: zero requests during the full loop. `localStorage`, `sessionStorage`, cookies, `indexedDB.databases()`, `caches.keys()`, and the URL are empty or clean in the production build (OPFS is used only by the test fixture).
- Non-regression: the existing 45 tests in 3 browsers. Relay controls are hidden in Firefox and WebKit.

### Benchmarks

Add scan (10k-file fixture), map, search, reply parse, diff, and loop latency to `npm run bench`. Publish numbers only after repeatable runs.

### Protocol trial (manual, Gemini Enterprise)

Run 10 real tasks on a synthetic repository. Record each reply.

| Metric | Target |
|---|---|
| Replies that parse without a manual fix | ≥ 90% |
| Edit blocks that apply on the first try | ≥ 85% |
| Median round trips per task | ≤ 3 |
| Median human actions per round trip (watch on) | ≤ 4 |
| Secrets or PII in any outgoing message | 0 |

Also measure the largest paste that the Gemini Enterprise chat accepts. Set the default token budget below it. If compliance is low, change the preamble first, not the parser.

## Documentation

All text in ASD-STE100.

- `docs/guide.md` and `guide-modal.ts`: new section "Work with a folder" (open, select files, the reply loop, Apply, Revert, Watch clipboard, Gem setup). Update Privacy: folder permission scope, the clipboard read rule, what Input Kit writes to disk and when, what Clear can and cannot remove, and the redacted line-number note.
- `docs/development.md`: relay architecture, "redact whole, then slice," the OPFS test approach, how to add a language outline.
- `README.md`: one short feature paragraph and a second demo GIF of the loop.

## Open decisions

| # | Decision | Recommendation |
|---|---|---|
| 1 | Diff colors | Neutral (no green or red), as specified. Alternative: add two muted tokens for added and removed lines |
| 2 | Hosting before clipboard watch | Use a dedicated origin (custom domain or subdomain), or run `npm run preview` locally on `127.0.0.1`. Keep the shared `github.io` origin for the features that need no permission |
| 3 | Gem mode setting | Keep it in the URL fragment (`#gem`) so a bookmark keeps it. It holds a setting, never user data. Browser history will record it |
| 4 | Auto-copy default when watch is on | Off. Require a separate session opt-in behind the gate |
| 5 | Atomic per-file apply | Yes, with "Apply matched blocks only" as a secondary action |
| 6 | Token budget default | 100k tokens (estimate) until the trial measures the real paste limit |

## Out of scope for Release 2

- Running commands, tests, or git operations.
- File deletion and rename.
- Regular-expression search.
- More than one folder at a time.
- Persistent sessions, saved selections, or saved labels.
- Browser extensions, bookmarklets, local models.
- Relay features in Firefox and WebKit.

## Release 3 candidates

- **Document Picture-in-Picture** mini window over the chat tab: reply status, Apply, Copy. Spike first to confirm clipboard access from the PiP window.
- **Test output file watch:** the developer runs `npm test > .input-kit/last-run.txt`. Input Kit attaches the newest output to the next message.
- **Signature-only neighbors:** send outlines (not full text) for files near the checked files.
- **Auto-split** for messages over the budget: numbered parts, with "Wait for part N of N."
- **Save message as file** for chats that accept attachments. The file holds redacted text only.
- **tsconfig path aliases** and more import languages.

## Research notes

- [Chrome persistent file permissions](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api), [writable streams](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable) and [clipboard reads](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/readText).

- [MDN File System API](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API): `showDirectoryPicker`, handle permissions, `createWritable`, OPFS.
- [MDN Clipboard API](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API): `readText` permission and focus rules.
- [MDN Trusted Types](https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API): policies and the worker URL sink.
- [MDN Document Picture-in-Picture](https://developer.mozilla.org/en-US/docs/Web/API/Document_Picture-in-Picture_API): Release 3 spike.
- [Aider edit formats](https://aider.chat/docs/more/edit-formats.html) and [copy/paste with web chat](https://aider.chat/docs/usage/copypaste.html): SEARCH/REPLACE markers, repo map.
- [Repo Prompt](https://repoprompt.com): XML diff format and review flow.
- [Repomix security](https://repomix.com/guide/security): sensitive-file checks during packing.
