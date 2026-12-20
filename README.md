<img src="assets/icon.svg" width="64" height="64" alt="Input Kit icon">

# Input Kit

Prepare logs, JSON responses, and code for an AI assistant. All processing runs locally in your browser.

## Features

- **Mask sensitive values locally.** Input Kit automatically masks credentials, private keys, API keys, email addresses, and sensitive JSON keys. It suggests IP addresses, user directories, hostnames, phone numbers, and structured IDs for review. It keeps timestamps, status codes, versions, prices, error codes, and line numbers by default.
- **Keep labels consistent across inputs.** Each masked value gets one label (for example, `EMAIL_1` or `ORDER_1`). That label stays the same across all inputs and headings. Labels do not change when you edit or reorder inputs. Input Kit skips labels that already exist in your input text.
- **Click to toggle masks.** In the Output pane, click a masked label to keep the original value. Click a suggested or kept value to mask it across all inputs.
- **Remove noise in a fixed order.** Input Kit removes ANSI codes by default. You can also collapse consecutive repeated lines, filter debug lines, remove leading timestamps, and compact valid JSON without altering large integers, duplicate keys, escapes, or decimals.
- **Combine multiple inputs safely.** A single input keeps its original format. Multiple inputs assemble into Markdown (with code fences longer than any fence in the input) or Plain text. File paths are shortened to basenames. Input Kit skips binary files and invalid UTF-8 files. It warns on `.env` and key files.
- **Zero network access after load.** The production build enforces a strict Content Security Policy (`connect-src 'none'`). It uses no analytics, no remote logs, no third-party scripts, and no browser storage.

## Documentation

- [USER-GUIDE.md](USER-GUIDE.md): Usage steps, masking rules, privacy details, and Clear limitations.
- [Input-Kit-Plan.md](Input-Kit-Plan.md): Product specification and test plan.

## Commands

```bash
npm install
npm run dev        # Start the Vite dev server
npm run build      # Check types and build static files in dist/
npm run preview    # Serve dist/ at http://127.0.0.1:4179
npm test           # Run Vitest unit tests
npm run test:e2e   # Run Playwright tests (Chromium, Firefox, WebKit)
npm run bench      # Run pipeline benchmarks (100 KiB to 50 MiB)
```

## Benchmarks (synthetic data)

| Sample | Input size | Elapsed time | Replacements |
|---|---:|---:|---:|
| 100 KiB log (collapse repeats) | 0.10 MiB | 117 ms | 1,136 |
| 1 MiB log (collapse repeats) | 1.00 MiB | 726 ms | 11,625 |
| 10 MiB log | 10.00 MiB | 6.7 s | 116,244 |
| 50 MiB log | 50.00 MiB | 66.6 s | 581,217 |
| 200 small JSON files (compact) | 0.03 MiB | 88 ms | 200 |

## Deployment

This repository includes `.github/workflows/deploy-pages.yml`. It builds `dist/` and deploys it to GitHub Pages on each push to `main` or `master`.
