# Proposal: VS Code Command to Prepare Selected Text

[Project overview](../README.md) · [User guide](guide.md) · [Development](development.md)

Evaluation for [issue #12](https://github.com/dante-e/input-kit/issues/12): should Input Kit add a VS Code command that sends the active editor selection through the local redaction pipeline, opens a review preview, and copies only after explicit confirmation?

## Summary and Recommendation

**Recommendation: Do not commit to a VS Code extension yet.**

Input Kit's detection and transformation core (`src/core/`) is already decoupled from the DOM and has zero runtime dependencies, so sharing it without duplicating rules is technically straightforward. However, the existing browser workflow already handles single and multi-input workflows with lower maintenance cost, automated deployment, and a stronger, easier-to-verify sandbox.

Revisit this proposal only if repeated user feedback shows that switching from an editor to the browser is a meaningful blocker. If pursued later, start with a small, unpublished local `.vsix` prototype (single selection, minimal review Webview, bundled via `esbuild`) rather than committing to Marketplace publishing and full UI parity.

---

## 1. Proposed Command UX

Keep the scope intentionally small—a single command triggered from the Command Palette or editor context menu (no startup activation, no sidebar, no workspace explorer integration):

- **Command**: e.g. `Input Kit: Prepare Selection for AI` (`inputKit.prepareSelection`).
- **Activation**: Rely on implicit `onCommand` activation (VS Code 1.74+) so the extension never loads until invoked.
- **Input handling**:
  1. Read only the active selection from `vscode.window.activeTextEditor` (`document.getText(selection)`). If there is no active editor or the selection is empty, show an informational message and stop without touching the clipboard.
  2. Build one `SourceItem` via `createSource` (`src/core/input.ts`) using `stripToBasename(document.fileName)` as the name so absolute paths are never passed into headings or notices. Passing `origin: 'file'` also enables `detectSensitiveFilenameWarning` for files like `.env`, `.pem`, `.key`, and `id_rsa`.
  3. Run `runPipeline` / `runPipelineWithProgress` (`src/core/pipeline.ts`) with default cleanup options (`createDefaultCleanupOptions()`), empty rules (`createEmptyReviewRules()`), and an empty replacement map (`createEmptyReplacementMap()`). Because `assembleOutput` (`src/core/output.ts`) omits headings and Markdown fences when `sourceResults.length === 1`, a single selection outputs cleanly without extra wrappers.
- **Review preview**: Open an in-memory preview showing:
  - Masked output text (bounded to `PREVIEW_CHAR_LIMIT` = 180,000 chars when input exceeds `PREVIEW_BYTE_LIMIT` = 256 KiB, matching `src/core/types.ts` and the browser UI, while keeping the full output in memory for copy).
  - Match highlights from `outputHighlights` (masked, suggested, repeat count, unresolved) and `recheckFindings` summary counts.
  - Optional interactive Keep/Mask toggles using the existing serializable `ReviewRules` and `ReplacementMapState` contracts.
  - **No automatic copy.** The clipboard is written (`vscode.env.clipboard.writeText`) only when the user explicitly clicks **Copy output** inside the preview.
  - Honest empty-result copy ("No matches found", never "all safe"), matching `docs/guide.md`.

### Preview surface comparison

| Surface | Pros | Cons |
|---|---|---|
| **WebviewPanel** with strict CSP | Supports colored highlights, inline Keep/Mask toggles, gated **Copy output** button, and avoids exposing preview text as a `TextDocument` to other VS Code extensions. | Higher complexity; requires CSP nonces, `postMessage` validation, XSS-safe plain-text rendering, and maintaining a second UI layer. |
| **Read-only virtual document** (`TextDocumentContentProvider`) | Very small surface, zero HTML/CSP code, native find/selection. | No inline Keep/Mask controls or rich highlight styling; users can bypass an explicit confirm button via `Ctrl+C`/`Cmd+C`; **registers a `TextDocument` visible to other extensions** listening to `onDidOpenTextDocument`. |

If a prototype is ever built, **WebviewPanel** is the better fit because it preserves explicit confirmation and does not broadcast sensitive unreviewed or partially redacted text to other extensions.

---

## 2. Safety and Privacy Guarantees

To match Input Kit's browser guarantees (`docs/guide.md`, `tests/e2e/privacy.spec.ts`):

- **Original file unchanged**: Read-only access to `activeTextEditor.document.getText(selection)`. Never call `editor.edit`, `WorkspaceEdit`, or `document.save`.
- **No workspace-wide access**: Never call `workspace.findFiles`, `workspace.fs`, iterate `workspace.textDocuments`, or register file watchers / indexing providers.
- **No telemetry or network calls**: No `@vscode/extension-telemetry`, `TelemetryLogger`, HTTP clients, or external fonts/assets. If a WebviewPanel is used, enforce a strict CSP (`default-src 'none'; connect-src 'none'; script-src 'nonce-...'; style-src 'nonce-...'`).
- **No persistence of user input**:
  - Do not write input text, output text, labels, rules, or filenames to `context.globalState`, `context.workspaceState`, `context.secrets`, `globalStorageUri`, or `storageUri`.
  - Do not create temp files or open **untitled** `TextDocument`s (VS Code Hot Exit can persist untitled buffers to disk across restarts).
  - Do not log input text, snippets, `recheckFindings` snippets, or paths to `console.*` or an `OutputChannel`.
  - Clear in-memory session state (`SourceItem`, `ReviewRules`, `ReplacementMapState`, `PipelineResult`) when the preview panel is disposed or when the user invokes **Clear**.
  - On tab restore/reload, do not serialize webview state (`getState`/`setState` disabled; no `WebviewPanelSerializer`).
- **Honest limitations**:
  - Once the user confirms **Copy output**, the extension cannot erase the OS clipboard.
  - As in the browser app, clearing JS references cannot guarantee physical erasure of freed RAM.
  - In Remote-SSH / Codespaces / Dev Containers, clarify `extensionKind` (`["ui"]` vs `["workspace"]`) because clipboard access and memory residency differ between remote hosts and the local UI window.

---

## 3. Sharing `src/core/` Without Duplicating Rules

### Audit of current `src/core/` boundaries

`src/core/` contains 10 TypeScript files (~6,228 lines) and already runs in Node.js (Vitest uses `environment: 'node'` in `vitest.config.ts`, and `npm run bench` runs via `tsx`).

| Property | Current state in `src/core/` | Impact on VS Code extension |
|---|---|---|
| External runtime dependencies | None (`package.json` has only `devDependencies`). | Clean; nothing extra to bundle or audit. |
| DOM globals (`window`, `document`, `navigator`, storage, `fetch`) | None. | Clean; safe in the extension host. |
| Node.js APIs (`fs`, `path`, `Buffer`, `process`) | None (`src/core/detection.ts:936` only checks the literal string prefix `'process.env.'`). | Clean; safe in both Node extension hosts and browser webviews. |
| Standard Web/ES2022 globals used | `globalThis.crypto?.randomUUID` with `Date.now()` fallback (`src/core/input.ts:18-21`), `TextDecoder('utf-8', { fatal: true })` (`src/core/input.ts:331,353`), `performance.now()` (`src/core/pipeline.ts:99,209`), `Uint8Array`. | All supported in Node 20+ and VS Code's Electron runtime. |
| Browser-typed helper | `importBrowserFiles(files: FileList \| File[], ...)` (`src/core/input.ts:360-404`) references DOM `FileList` and `File` types. | Requires `DOM` in `tsconfig.json`'s `lib`. Should be moved out to a browser-only module before enforcing a DOM-free extension `tsconfig`. |
| Relative import extensions | Every internal import uses explicit `.ts` extensions (e.g. `./detection.ts`), paired with `moduleResolution: "bundler"`, `allowImportingTsExtensions: true`, and `noEmit: true` in `tsconfig.json`. | Direct `tsc` emit into CommonJS will not work without `rewriteRelativeImportExtensions` (TS 5.7+) or a bundler like `esbuild`. |
| Background worker layer (`src/worker/`) | `processor.worker.ts` relies on Web Worker `self` (`DedicatedWorkerGlobalScope`). `worker-client.ts` uses a 64 KiB sync threshold and falls back to synchronous `runPipeline` when `typeof Worker === 'undefined'`. | Extension host has no Web Worker global. Small selections can run synchronously; large selections would need a thin Node `worker_threads` wrapper around `runPipelineWithProgress` to avoid blocking the shared extension host thread. |

### Packaging options

1. **In-repo extension package bundled with `esbuild` (recommended if built)**
   - Place the extension in a dedicated subfolder (e.g. `extensions/vscode/`) with its own `package.json`, `tsconfig.json`, and devDependencies (`@types/vscode`, `esbuild`, `@vscode/vsce`).
   - Import `../../src/core/pipeline.ts`, `input.ts`, `review.ts`, and `types.ts` directly. `esbuild` resolves `.ts` extensions natively and emits a single bundled extension host entrypoint (e.g. `dist/extension.cjs`) with `vscode` marked external.
   - Pros: single source of truth, zero rule duplication, minimal churn to existing web app build and `.github/workflows/deploy-pages.yml`.
   - Cons: needs a separate `npm ci` / check step when modifying extension files.
2. **npm workspace with an extracted `@input-kit/core` package**
   - Pros: cleanest long-term boundary and enforces a DOM-free `tsconfig` for core.
   - Cons: unnecessary churn while Input Kit is a single private `0.1.0` web app (moves files and updates imports across `src/worker/`, `src/state/`, `tests/`, and CI configs).
3. **Copying or forking `src/core/` into a separate repo**
   - **Reject.** Guarantees drift across detection rules, JSON CST parsing, IP parsing, overlap resolution, and `recheckFinalOutput`.

**Prerequisite cleanup (if Option 1 or 2 is adopted):** move `importBrowserFiles` out of `src/core/input.ts` into a browser-only adapter module so a DOM-free `tsconfig` can typecheck all of `src/core/` cleanly.

### Testing strategy (if built)

- Keep existing `tests/unit/*.test.ts` as the single test suite for detection, overlap resolution, JSON CST, cleanup, and output recheck logic.
- Add a DOM-free typecheck (or `esbuild` bundle check) targeting the extension entry point so browser-only APIs cannot slip into `src/core/`.
- Add unit tests for the extension controller with a mocked VS Code API covering: empty/no selection, original file untouched, clipboard unchanged before confirmation, basename sanitization, sensitive filename warnings, and state clearing on close.
- Add an Extension Development Host integration test (`@vscode/test-cli` / `@vscode/test-electron`) verifying Webview CSP, XSS-safe rendering of hostile HTML/Markdown/ANSI (mirroring `tests/e2e/privacy.spec.ts`), no workspace file writes, and no `globalState`/`workspaceState` writes.

---

## 4. Maintenance Cost vs Existing Browser Workflow

| Dimension | Existing browser app | Proposed VS Code extension |
|---|---|---|
| **Build & deployment** | `vite build` → static `dist/` deployed automatically to GitHub Pages (`.github/workflows/deploy-pages.yml`). | Separate `esbuild` bundle + `.vsix` packaging + extension manifest (`contributes.commands`, `engines.vscode`). |
| **Distribution & release overhead** | Instant on push to `master`; zero user install or update friction. | VS Code Marketplace / Open VSX publisher setup, token rotation, semver releases, changelogs, and user updates. |
| **API & environment churn** | Stable Web standards and a single CSP meta tag (`vite.config.ts`). | Tracking `@types/vscode` engine floor, API deprecations, Remote-SSH/Codespaces/Web host differences, and `worker_threads` handling. |
| **Security & trust burden** | Browser sandbox + `connect-src 'none'` + automated checks in `tests/e2e/privacy.spec.ts`. | Extension host runs with Node.js/filesystem permissions, so users must trust a much larger privilege surface; adds Webview CSP + `postMessage` boundary and third-party extension interactions. |
| **UX parity** | One UI (`src/ui/`) covering multi-input tabs, drag-and-drop, paste, undo, custom rules, label renaming, cleanup toggles, filters, and JSON compacting. | Either a minimal single-selection preview (losing most multi-input features) or maintaining a second UI implementation. |
| **Test & CI cost** | Fast Vitest + Playwright on Node 20. | Adds separate lockfile/deps, Electron/VS Code test harness downloads, and extension host integration tests. |
| **User benefit** | Works in any browser, zero setup; requires one copy/paste step. | Eliminates the browser switch for single-selection redaction directly inside VS Code. |

---

## Decision Criteria to Revisit

Reopen implementation of this proposal if:

1. Users regularly report that switching to the browser app slows down their workflow enough to justify installing and trusting an editor extension.
2. There is a concrete owner for Marketplace publishing, token/release hygiene, and Electron integration tests.
3. Scope stays capped at **single selection → in-memory Webview preview → explicit Copy output** (sharing `src/core/` via `esbuild` after isolating `importBrowserFiles`), without attempting full multi-input parity.
