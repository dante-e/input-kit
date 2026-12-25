import { expect, test } from '@playwright/test';

const TEXT = 'INFO upstream ok customer=cust_92a8f1b';

for (const enabled of [true, false]) {
  test(`the ML detector is ${enabled ? 'on by default' : 'off with ?ml=0'}`, async ({ page }) => {
    await page.goto(enabled ? '/' : '/?ml=0');
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));

    await page.getByTestId('input-editor').fill(TEXT);
    await expect(page.getByTestId('output-preview')).toHaveText(
      enabled ? 'INFO upstream ok customer=CUSTOMER_1' : TEXT,
    );
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
    expect(requests).toEqual([]);
  });
}

test('Mask all and Unmask all toggle every finding at once', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('input-editor').fill('INFO email=a@example.com customer=cust_92a8f1b');
  await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
  const output = page.getByTestId('output-preview');
  await expect(output).toHaveText('INFO email=EMAIL_1 customer=CUSTOMER_1');

  await page.getByTestId('summary-btn').click();
  await expect(page.getByTestId('mask-all-btn')).toBeDisabled();
  await page.getByTestId('unmask-all-btn').click();
  await expect(output).toHaveText('INFO email=a@example.com customer=cust_92a8f1b');

  await page.getByTestId('mask-all-btn').click();
  await expect(output).toHaveText('INFO email=EMAIL_1 customer=CUSTOMER_1');
});

test('auto-masks person parents, keeps object parents, and asks for review on unknown parents', async ({ page }) => {
  await page.goto('/');
  await page
    .getByTestId('input-editor')
    .fill('{"customer":{"name":"Rose"},"theme":{"name":"Cobalt"},"acmeThing":{"name":"Elena"}}');
  const copy = page.getByTestId('copy-output');
  const output = page.getByTestId('output-preview');
  await expect(copy).toHaveText('Copy · 1 unreviewed', { timeout: 10000 });
  await expect(page.getByTestId('summary-btn')).toContainText('1 review');
  await expect(output).toHaveText(
    '{"customer":{"name":"CUSTOMER_1"},"theme":{"name":"Cobalt"},"acmeThing":{"name":"Elena"}}',
  );

  // One click masks the gray-area review item and clears the unreviewed count.
  await output.getByText('Elena', { exact: true }).click();
  await expect(output).toHaveText(
    '{"customer":{"name":"CUSTOMER_1"},"theme":{"name":"Cobalt"},"acmeThing":{"name":"VALUE_1"}}',
  );
  await expect(copy).toHaveText('Copy output');
});
