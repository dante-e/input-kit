import { expect, test } from '@playwright/test';

test('the Copy button counts values that still need a decision', async ({ page }) => {
  await page.goto('/?ml=0');
  const editor = page.getByTestId('input-editor');
  const copy = page.getByTestId('copy-output');
  const output = page.getByTestId('output-preview');

  await editor.fill('email=maya@example.com');
  await expect(copy).toHaveText('Copy output');

  // Copies of a short password can be ordinary words, so Input Kit asks about them.
  await editor.fill('password=admin token=welcome\nopened the admin page\nadmin page\nwelcome back');
  await expect(copy).toHaveText('Copy · 3 unreviewed');
  await expect(copy).toBeEnabled();
  await expect(page.getByTestId('summary-btn')).toContainText('3 review');

  // Repeated values group into one row in the unresolved list.
  await page.getByTestId('summary-btn').click();
  const rows = page.getByTestId('unresolved-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('admin');
  await expect(rows.nth(0)).toContainText('2×');
  await expect(rows.nth(1)).toContainText('welcome');
  await expect(rows.nth(1)).not.toContainText('1×');
  await page.getByTestId('review-panel-close').click();

  // Masking a value and keeping a value are both decisions.
  await output.getByText('admin', { exact: true }).first().click();
  await expect(copy).toHaveText('Copy · 1 unreviewed');
  await output.getByText('welcome', { exact: true }).click();
  await expect(copy).toHaveText('Copy output');
  await output.getByText('TOKEN_1', { exact: true }).last().click();
  await expect(output).toContainText('welcome back');
  await expect(copy).toHaveText('Copy output');
});
