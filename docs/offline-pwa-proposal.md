# Offline Installable App (PWA) Proposal

[Project overview](../README.md) · [User guide](guide.md) · [Development](development.md) · Issue [#11](https://github.com/dante-e/input-kit/issues/11)

**Status:** Proposal only — no implementation committed yet.  
**Recommendation:** **Defer** until users ask for browser-installed offline access without local tooling. If implemented later, use a **minimal hand-rolled Service Worker and Web App Manifest** (Option B below), not Workbox/`vite-plugin-pwa`.

Developers handling sensitive logs may want to load Input Kit once, disconnect from the network, and launch it cold before pasting any data. This document evaluates caching only versioned static application assets while keeping Input Kit's privacy boundary and #6 guarantees intact.

---

## 1. Current Baseline

Grounded in `master` (`00bfed7`):

| Area | Current state |
| --- | --- |
| Build & base path | Vite 6 with `base: './'`, `worker: { format: 'es' }`, `assetsInlineLimit: 0`, `sourcemap: false` ([`vite.config.ts`](../vite.config.ts)) |
| Deployment | GitHub Actions uploads `./dist` to GitHub Pages at `https://dante-e.github.io/input-kit/` ([`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml)) — no custom HTTP response headers can be configured |
| Production CSP | Injected as a `<meta http-equiv="Content-Security-Policy">` tag during build and as HTTP headers in `vite preview`: `default-src 'self'; connect-src 'none'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; style-src 'self'; script-src 'self'; worker-src 'self'` |
| Worker loading | Lazy-loaded module worker (`new Worker(new URL('./processor.worker.ts', import.meta.url), { type: 'module' })`) created only when active input length reaches `DEFAULT_SYNC_THRESHOLD_BYTES` (`64 * 1024`) ([`src/worker/worker-client.ts`](../src/worker/worker-client.ts)) |
| Persistent storage | None. `src/` makes zero use of `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`, Cache Storage, or Service Workers |
| Icons & images | `public/icon.svg` (362 B, `32×32` viewBox) and `public/input-kit.png` (54,293 B, `1200×630` Open Graph card referenced from `og:image`) |
| Issue [#6](https://github.com/dante-e/input-kit/issues/6) | **Resolved on `master`** (`991acff`, `00bfed7`): README, guide, and modal document the static worker script request, and Playwright verifies network behavior |

### Current production build footprint (`dist/` at `00bfed7`)

| File | Uncompressed size | Precache? | Reason |
| --- | ---: | --- | --- |
| `index.html` | 1,830 B | Yes | App shell entry point (also covers `./#example`) |
| `assets/index-B0p3kY0R.js` | 141,415 B | Yes | Main application bundle (content-hashed) |
| `assets/index-Cnfjv6lc.css` | 37,713 B | Yes | Stylesheet bundle (content-hashed) |
| `assets/processor.worker-CCcD1fbA.js` | 61,417 B | Yes | Lazy-loaded worker bundle (content-hashed) |
| `icon.svg` | 362 B | Yes | App icon used in header and favicon |
| `input-kit.png` | 54,293 B | **No** | Open Graph preview image only; never loaded at runtime |

Total runtime precache payload: **242,737 B (~237 KiB) uncompressed** (plus any PNG install icons added for a manifest).

---

## 2. Proposed Scope (If Implemented)

Only versioned, build-time enumerated static assets would be cached:

1. **Build-time asset list:** A small Vite `closeBundle` plugin enumerates emitted HTML, JS/CSS bundles, the hashed `processor.worker-*.js` script, `icon.svg`, manifest, and install icons, then injects the list and a content-derived build hash directly into `dist/sw.js`.
   - Because `PipelineWorkerClient` loads the worker lazily, **explicitly precaching `processor.worker-*.js` is mandatory**. Otherwise, a user who only tries the small payment example online will lack the worker once offline and hit a failure when importing ≥ 64 KiB of input.
   - `input-kit.png` stays excluded from the precache.
2. **Web App Manifest (`public/manifest.webmanifest`):**
   - Use relative URLs matching `base: './'` and the GitHub Pages project subpath: `"start_url": "./"`, `"scope": "./"`, `"display": "standalone"`.
   - Add PNG icons (`192×192`, `512×512`, and optionally `180×180` `apple-touch-icon`) because Chromium install prompts and Safari "Add to Dock" expect raster icons in addition to `icon.svg`.
   - Link via `<link rel="manifest" href="./manifest.webmanifest" />` in [`index.html`](../index.html).
3. **Minimal Service Worker (`public/sw.js` → `dist/sw.js`):**
   - Register from `./sw.js` with `{ scope: './' }` so it is strictly scoped to `/input-kit/` on GitHub Pages and cannot affect sibling sites under `dante-e.github.io/`.
   - No runtime caching, no external requests, no background sync, no push notifications, and no `postMessage` API accepting user content.
   - `fetch` handler serves **only** exact matches from the current versioned precache (plus cached `./index.html` for same-origin navigation requests within scope, preserving `./#example` since fragments are never sent in requests).

---

## 3. Privacy & Persistence Boundary

Adding a Service Worker introduces **one** persistent origin store that Input Kit does not currently use: **Cache Storage** (plus the browser's SW registration record).

Required invariants:

| Store | Allowed contents | User content allowed? |
| --- | --- | --- |
| Cache Storage (`input-kit-shell-<buildHash>`) | Only the build-time allowlist of static files written during `install` | **Never** |
| Service Worker script/state | Static asset list and build hash only; no `postMessage` data channel | **Never** |
| `localStorage` / `sessionStorage` / cookies | Empty | **Never** |
| `indexedDB` | Unused / empty | **Never** |
| URL | Only static `#example` fragment when opened from README | **Never** |

Enforcement details:

- The `fetch` handler must be **read-only** with respect to Cache Storage — never call `cache.put()` on runtime responses.
- Ignore non-`GET` requests and requests outside the SW scope.
- **Clear** (`WorkspaceStore.clearWorkspace()` + `PipelineWorkerClient.terminateAndReset()`) continues to reset in-memory state and terminate the worker. It does **not** delete Cache Storage because Cache Storage holds no user data; user-facing docs should state this distinction clearly.
- Honest limitation: Cache Storage and the browser's SW registry still record in the browser profile *that* Input Kit was installed/cached (site metadata, not log content). Browser/OS-managed memory and clipboard caveats already documented in [`docs/guide.md`](guide.md#limitations-of-clear) remain unchanged.

---

## 4. Update Lifecycle & Cache Invalidation

The primary correctness risk with a lazy-loaded worker is a **version skew** between an already-open tab and a newly deployed build:

> Tab A loads `index-AAA.js` while online and stays below 64 KiB. GitHub Pages deploys build `BBB`, removing `processor.worker-AAA.js`. If the new Service Worker calls `skipWaiting()` + `clients.claim()` and immediately deletes cache `AAA`, then Tab A's first large import will fail to fetch `processor.worker-AAA.js`.

Safe rollout lifecycle:

1. **Versioned cache names:** Derive the cache key from the build's precache list (e.g., `input-kit-shell-<buildHash>`).
2. **Atomic `install`:** Run `cache.addAll(PRECACHE_URLS)` in `install`. If any asset fails to download, installation aborts cleanly and the previous SW and cache stay active.
3. **No forced `skipWaiting()`:** Let the new SW stay in the `waiting` state until all tabs controlled by the previous SW close or reload. This prevents any active tab from losing its matching `processor.worker-*.js`.
4. **Deferred cleanup in `activate`:** Delete older `input-kit-shell-*` caches only when `activate` runs (after the previous SW no longer controls any clients).
5. **Update discovery on GitHub Pages:** GitHub Pages serves static files with default HTTP caching (`Cache-Control: max-age=600`) and no custom header override. `sw.js` must **not** be precached. Browsers check `./sw.js` on navigation, so a newly deployed build propagates once the Pages CDN cache expires (up to ~10 minutes) plus one navigation/reload cycle.
6. **Atomic deploy:** `.github/workflows/deploy-pages.yml` publishes `./dist` as one GitHub Pages artifact via `actions/deploy-pages@v4`, so `sw.js` and its referenced hashed bundles go live together.
7. **Recovery / rollback:** If a broken SW ever ships, publish a minimal replacement `sw.js` that calls `self.registration.unregister()` and deletes `input-kit-shell-*` caches, or instruct users to remove the site data in browser settings.

*(Optional later enhancement: an unobtrusive "Update ready — reload" prompt when `registration.waiting` is present. Not required for an MVP.)*

---

## 5. Coordination with Issue #6

Issue [#6](https://github.com/dante-e/input-kit/issues/6) is already resolved on `master`:

- **CSP ([`vite.config.ts`](../vite.config.ts)):**
  - `worker-src 'self'` already permits same-origin Service Worker registration, and `manifest-src` falls back to `default-src 'self'`.
  - **Key implementation gotcha:** `<meta http-equiv="Content-Security-Policy">` applies only to `index.html`, **not** to `sw.js`. On GitHub Pages, `sw.js` has no HTTP CSP header, so `cache.addAll()` / `fetch()` work normally while `index.html` keeps `connect-src 'none'`. However, **`vite preview` sends `PROD_CSP` as an HTTP header on every response including `sw.js`**, which will block `cache.addAll()` inside `sw.js` under `connect-src 'none'`. Implementation would need to serve a separate header rule for `sw.js` in `preview.headers` (or a custom preview middleware) while keeping `connect-src 'none'` on HTML documents.
- **Privacy wording (`README.md`, `docs/guide.md`, `src/ui/guide-modal.ts`):**
  - Today these state: *"For large inputs, the browser can load a worker script from the Input Kit site."*
  - With a Service Worker, that sentence remains accurate for first load before SW activation, and should be supplemented with one short note: the browser caches only static app files (including the worker script) for offline launch, never input text, and **Clear** does not remove cached app files.
- **Playwright tests ([`tests/e2e/privacy.spec.ts`](../tests/e2e/privacy.spec.ts)):**
  - The existing test *"large imports can fetch only the worker script, including after Clear"* asserts `expect(requests.length).toBeGreaterThan(0)` via `page.context().on('request', ...)`. If a Service Worker is active and controls the page, SW-handled fetches and initial registration requests (`./sw.js`, `./manifest.webmanifest`, icons) change what that listener sees across Chromium, Firefox, and WebKit.
  - Tests would need to be split cleanly into:
    1. Cold first load (before SW control): keep the #6 assertions for payment example and large-input worker fetch.
    2. Installed / SW-controlled offline mode: assert zero **network** requests after `context.setOffline(true)` for cold launch, large imports before and after Clear.
    3. Persistence audit: extend *"no secrets stored in localStorage, sessionStorage, cookies, or URL"* to assert Cache Storage keys match only the build-time static allowlist (no input markers) and `indexedDB.databases()` is empty where supported.
    4. CSP check: continue asserting `default-src 'self'` and `connect-src 'none'` on the document response/meta tag.

Note: #6 originally framed two ways to avoid the surprise worker request: load all assets up front or document the static request. #6 chose documenting the static request. Precaching the worker in a Service Worker also solves offline readiness without eagerly initializing a worker thread for users who only paste small inputs.

---

## 6. Cold Offline Launch Verification Plan

Before shipping any offline implementation, verify on Chromium, Firefox, and WebKit (matching [`playwright.config.ts`](../playwright.config.ts)) against a **production build** served under a `/input-kit/` subpath (to catch root-relative path bugs that serving at `/` would hide):

1. **Fresh prime (without large import):** Load the app online in a clean browser context. Do **not** import any file yet (so the HTTP cache cannot mask a missing precached worker). Wait for `navigator.serviceWorker.ready`.
2. **Cache allowlist check:** Confirm Cache Storage contains `index.html`, `index-*.js`, `index-*.css`, `processor.worker-*.js`, `manifest.webmanifest`, and app icon(s), and excludes `input-kit.png`.
3. **Go offline:** Enable `context.setOffline(true)` (plus a manual OS network-off check after browser install/shortcut).
4. **Cold offline launch:** Close the page and open a fresh page to `/input-kit/` (and `/input-kit/#example`) while offline. Confirm the app renders with `navigator.serviceWorker.controller` active and zero network errors.
5. **Large-file processing in worker:** Import a synthetic UTF-8 file >256 KiB (exceeding both the 64 KiB worker threshold and 256 KiB bounded-preview limit, e.g., the ~317 KiB sentinel payload pattern in [`tests/e2e/large-payload.spec.ts`](../tests/e2e/large-payload.spec.ts)). Confirm `input-bounded-banner`, `output-bounded-banner`, and enabled **Copy output** complete offline.
6. **Copy output:** Click **Copy output** and verify the full text including the end sentinel reaches the clipboard while offline.
7. **Clear and second large import:** Click **More → Clear**, confirm empty state and disabled **Copy output**, then import a **second** large file (>64 KiB) offline and verify the freshly spawned worker runs offline.
8. **Persistence audit:** Verify no input sentinel appears in Cache Storage keys/entries, `localStorage`, `sessionStorage`, `document.cookie`, `indexedDB`, or `window.location.href`.
9. **Manual install smoke check:**
   - Chromium/Edge desktop: verify install prompt / "Install Input Kit" works and cold launch succeeds with networking disabled.
   - Safari/macOS: verify "Add to Dock" uses crisp icon and cold launch works offline (note WebKit's stricter storage eviction rules for infrequently used sites).
   - Firefox desktop: note there is no native desktop PWA install prompt, though offline SW launch still works.

---

## 7. Options & Tradeoffs

| Option | Pros | Cons | Maintenance cost |
| --- | --- | --- | --- |
| **A. Status quo (no SW)** | Zero new persistent browser state; zero update-skew risk; #6 already documents exact network behavior; privacy guarantees stay trivially auditable | Cannot cold-launch from `dante-e.github.io/input-kit/` while disconnected; users wanting offline isolation must run `npm ci && npm run build && npm run preview` locally (since ES module bundles do not run over `file://`) | None |
| **B. Minimal hand-rolled SW + manifest** | ~60-line auditable SW; zero new dependencies; full control over read-only Cache Storage and strict precache allowlist; cold offline launch including lazy worker | Introduces Cache Storage and update-skew failure modes; requires small Vite precache plugin, raster PNG icons, `vite preview` header split for `sw.js`, subpath preview test harness, and updated #6 docs/tests; GitHub Pages 10-min cache delay applies | Low–moderate |
| **C. `vite-plugin-pwa` / Workbox** | Standard tooling; handles precache revisioning and manifest generation out of the box | Large dependency tree and opaque generated runtime for only 5 static files (~237 KiB); harder for security-conscious users to audit | Moderate (dependency upgrades + plugin config) |

---

## 8. Recommendation

**Keep Option A for now and close the exploration until users ask for browser-installed offline usage.**

Rationale:

- Input Kit's current guarantees (zero telemetry, zero external requests, `connect-src 'none'`, no persistent storage, verified worker-only lazy request from #6) are simple, easy to verify, and already documented.
- Developers who must process highly sensitive logs strictly offline already have a deterministic path: run the production build locally on `127.0.0.1` without relying on browser-managed Service Worker updates or GitHub Pages' 10-minute cache TTL.
- Adding a Service Worker trades away zero-persistence simplicity for convenience. If user feedback justifies offline installability from GitHub Pages, implement **Option B** using the scope, privacy invariants, update lifecycle, #6 coordination, and verification plan recorded above.
