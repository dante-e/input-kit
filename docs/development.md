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

## The model

The model checks the values that the rules do not match. It has two parts, and Input Kit averages their scores:

- A small neural network reads the characters of the value and the text on both sides of it.
- A set of decision trees reads features of the value, such as its length, its mix of characters, and its field name.

A fast first check skips most ordinary words. The code is in `src/core/detection/ml`. The trained weights are in `weights.ts` and `nn-weights.ts` in that directory. Do not edit these two files.

`ml/generate.ts` writes synthetic training data. In `ml/data/dev.txt`, the marks `«` and `»` surround each sensitive value.

1. Run `npm run ml:eval` to test the model on `ml/data/dev.txt`. The report shows the values that the model finds and its false alarms.
2. Install [uv](https://docs.astral.sh/uv/) to train the model.
3. Run `npm run ml:train` to make the data, train the model, and write the weights.

If `ml/data` contains `real-dev.txt`, `real-dev2.txt`, or `real-check.txt`, the script also trains on those logs. They are not in this repository because their license is not clear, so your weights can differ from the published ones.

To compare the output without the model, add `?ml=0` to the address of the application.

## Deployment

GitHub Actions tests and builds each push to `main` or `master`. If the checks pass, the workflow publishes `dist` to GitHub Pages.

The [workflow file](../.github/workflows/deploy-pages.yml) defines the deployment steps.

The tests run in the Playwright container image. When you upgrade `@playwright/test`, change the image tag in the workflow file to the same version.
