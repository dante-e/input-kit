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

test('the message goes away by itself, but not under the pointer', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByTestId('input-editor').fill('from=203.0.113.71');
  await page.clock.runFor(1000);
  await page.getByTestId('output-preview').getByText('IP_1', { exact: true }).click();
  const toast = page.getByTestId('reveal-toast');
  await toast.hover();
  await page.clock.runFor(30_000);
  await expect(toast).toBeVisible();
  await page.mouse.move(5, 5);
  await page.clock.runFor(11_000);
  await expect(toast).toHaveCount(0);
  await expect(page.getByTestId('output-preview')).toHaveText('from=203.0.113.71');
});

test('the message fits a phone and leaves the bottom bar free', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await page.getByTestId('input-editor').fill(`customer_email=${'a-very-long-name'.repeat(3)}@example.com`);
  await page.getByTestId('mobile-tab-output').click();
  await page.getByTestId('output-preview').getByText('EMAIL_1', { exact: true }).click();
  const toast = (await page.getByTestId('reveal-toast').boundingBox())!;
  const undo = (await page.getByTestId('reveal-undo').boundingBox())!;
  const copy = (await page.getByTestId('copy-output').boundingBox())!;
  expect(toast.x).toBeGreaterThanOrEqual(0);
  expect(toast.x + toast.width).toBeLessThanOrEqual(360);
  expect(undo.x + undo.width).toBeLessThanOrEqual(toast.x + toast.width);
  expect(undo.height).toBeGreaterThanOrEqual(32);
  expect(toast.y + toast.height).toBeLessThanOrEqual(copy.y);
});
