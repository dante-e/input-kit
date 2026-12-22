import { expect, test } from '@playwright/test';

test('the Copy button counts values that still need a decision', async ({ page }) => {
  await page.goto('/?ml=0');
  const editor = page.getByTestId('input-editor');
  const copy = page.getByTestId('copy-output');
  const output = page.getByTestId('output-preview');

  await editor.fill('email=maya@example.com');
  await expect(copy).toHaveText('Copy output');

  // Copies of a short password can be ordinary words, so Input Kit asks about them.
  await editor.fill('password=admin token=welcome\nopened the admin page\nwelcome back');
  await expect(copy).toHaveText('Copy · 2 unreviewed');
  await expect(copy).toBeEnabled();
  await expect(page.getByTestId('summary-btn')).toContainText('2 review');

  // Masking a value and keeping a value are both decisions.
  await output.getByText('admin', { exact: true }).click();
  await expect(copy).toHaveText('Copy · 1 unreviewed');
  await output.getByText('welcome', { exact: true }).click();
  await expect(copy).toHaveText('Copy output');
  await output.getByText('TOKEN_1', { exact: true }).last().click();
  await expect(output).toContainText('welcome back');
  await expect(copy).toHaveText('Copy output');
});

test('the Copy button copies in one click and fits a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await page.getByTestId('input-editor').fill(`password=admin${'\nopened the admin page'.repeat(4)}`);
  const copy = page.getByTestId('copy-output');
  await expect(copy).toHaveText('Copy · 4 unreviewed');
  const box = (await copy.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  const summary = (await page.getByTestId('summary-btn').boundingBox())!;
  expect(summary.x + summary.width).toBeLessThanOrEqual(box.x);
  await copy.click();
  await expect(copy).toHaveText(/Copied|Copy failed/);
});
