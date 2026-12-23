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

test('masks a whole multilingual name while leaving the translated message readable', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('input-editor').fill('{"customerName":"王小明","message":"请求成功"}');
  await expect(page.getByTestId('output-preview')).toHaveText('{"customerName":"CUSTOMER_1","message":"请求成功"}');
});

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
