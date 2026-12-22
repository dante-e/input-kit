import { expect, test } from '@playwright/test';

const TEXT = 'INFO upstream ok customer=cust_92a8f1b';

for (const enabled of [true, false]) {
  test(`the ML detector is ${enabled ? 'on by default' : 'off with ?ml=0'}`, async ({ page }) => {
    await page.goto(enabled ? '/' : '/?ml=0');
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));

    await page.getByTestId('input-editor').fill(TEXT);
    await expect(page.getByTestId('output-preview')).toContainText('cust_92a8f1b');
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
    await expect(page.getByTestId('output-preview').locator('.hl-suggested')).toHaveCount(enabled ? 1 : 0);
    expect(requests).toEqual([]);
  });
}

test('Mask all and Unmask all toggle every finding at once', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('input-editor').fill('INFO email=a@example.com customer=cust_92a8f1b');
  await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
  await expect(page.getByTestId('output-preview')).toContainText('EMAIL_1');
  await expect(page.getByTestId('output-preview')).toContainText('cust_92a8f1b');

  await page.getByTestId('summary-btn').click();
  await page.getByTestId('mask-all-btn').click();
  await expect(page.getByTestId('output-preview')).not.toContainText('cust_92a8f1b');
  await expect(page.getByTestId('output-preview')).toContainText('CUSTOMER_1');

  await page.getByTestId('unmask-all-btn').click();
  await expect(page.getByTestId('output-preview')).toContainText('a@example.com');
  await expect(page.getByTestId('output-preview')).toContainText('cust_92a8f1b');
});
