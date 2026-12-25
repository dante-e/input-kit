import { expect, test } from '@playwright/test';

test('a click on a label says which value is visible, and Undo masks it again', async ({ page }) => {
  await page.goto('/');
  const editor = page.getByTestId('input-editor');
  const output = page.getByTestId('output-preview');
  const toast = page.getByTestId('reveal-toast');
  const masked = 'from=IP_1 to=IP_2\nretry from=IP_1';
  await editor.fill('from=203.0.113.71 to=10.0.14.22\nretry from=203.0.113.71');
  await expect(output).toHaveText(masked);
  await expect(toast).toHaveCount(0);

  await output.getByText('IP_1', { exact: true }).first().click();
  await expect(toast).toContainText('203.0.113.71 is now visible in 2 places');
  await expect(output).toContainText('retry from=203.0.113.71');
  await page.getByTestId('reveal-undo').click();
  await expect(output).toHaveText(masked);
  await expect(toast).toHaveCount(0);

  // The message always belongs to the last step, so Undo cannot take back something else.
  await output.getByText('IP_1', { exact: true }).first().click();
  await output.getByText('IP_2', { exact: true }).click();
  await expect(toast).toContainText('10.0.14.22 is now visible');
  await page.getByTestId('reveal-undo').click();
  await expect(output).toContainText('from=203.0.113.71 to=IP_2');
  await expect(toast).toHaveCount(0);

  // Masking a value again reveals nothing.
  await output.getByText('203.0.113.71', { exact: true }).first().click();
  await expect(output).toHaveText(masked);
  await expect(toast).toHaveCount(0);
});
