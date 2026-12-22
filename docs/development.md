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
5. Run `npm run bench` to run the pipeline benchmarks.

Playwright starts a local server on port 4179. Stop any other application on port 4179 before you run the tests.

## Deployment

GitHub Actions tests and builds each push to `main` or `master`. If the checks pass, the workflow publishes `dist` to GitHub Pages.

The [workflow file](../.github/workflows/deploy-pages.yml) defines the deployment steps.

The tests run in the Playwright container image. When you upgrade `@playwright/test`, change the image tag in the workflow file to the same version.
