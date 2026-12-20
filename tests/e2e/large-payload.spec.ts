import { expect, test, type Page } from '@playwright/test';

async function installClipboardSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store: { text: string | null } = { text: null };
    (window as unknown as { __copiedText: () => string | null }).__copiedText = () => store.text;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string): Promise<void> => {
          store.text = text;
        },
        readText: async (): Promise<string> => store.text ?? '',
      },
      configurable: true,
    });
  });
}

test.describe('Input Kit large payload and concurrency', () => {
  test('Stage 5 exit test: bounded preview still copies full output beyond preview limit', async ({
    page,
  }) => {
    await installClipboardSpy(page);
    await page.goto('/');

    // Build > 300 KiB payload with unique sentinel at the very end
    const line = 'INFO worker tick status=200 latency_ms=14 component=scheduler\n';
    const repeatCount = 5200; // ~317 KiB
    const sentinel = 'SENTINEL_END_9999';
    const largePayload = `${line.repeat(repeatCount)}${sentinel}\n`;

    // Upload as a file so we avoid slow keystroke simulation
    await page.getByTestId('file-input').setInputFiles({
      name: 'large.log',
      mimeType: 'text/plain',
      buffer: Buffer.from(largePayload, 'utf8'),
    });

    await expect(page.getByTestId('input-bounded-banner')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 15000 });
    await expect(page.getByTestId('output-bounded-banner')).toBeVisible();

    // Verify DOM preview is bounded and excludes the far sentinel
    const previewText = await page.getByTestId('output-preview').textContent();
    expect(previewText).not.toBeNull();
    expect(previewText!.length).toBeLessThan(largePayload.length);
    expect(previewText).not.toContain(sentinel);

    // Verify Copy output includes the FULL buffer with sentinel intact
    await page.getByTestId('copy-output').click();
    await expect(page.getByTestId('copy-output')).toHaveText('Copied');

    const copied = await page.evaluate(() =>
      (window as unknown as { __copiedText: () => string | null }).__copiedText(),
    );
    expect(copied).not.toBeNull();
    expect(copied).toContain(sentinel);
    expect(copied!.length).toBe(largePayload.length);
  });

  test('fast consecutive edits and Clear leave no stale output', async ({ page }) => {
    await page.goto('/');

    const editor = page.getByTestId('input-editor');
    await editor.fill('FIRST_REV_1111 email=one@example.com\n'.repeat(200));
    await editor.fill('SECOND_REV_2222 email=two@example.com\n'.repeat(200));
    await editor.fill('FINAL_REV_3333 email=three@example.com\n'.repeat(100));

    // Clear immediately while worker may still be processing
    await page.getByTestId('more-options-btn').click();
    await page.getByTestId('menu-clear').click();

    await expect(page.getByTestId('empty-state')).toBeVisible();
    await expect(page.getByTestId('copy-output')).toBeDisabled();

    // Wait briefly to confirm no delayed stale worker result arrives after Clear
    await page.waitForTimeout(400);
    expect(await page.getByTestId('output-preview').textContent()).toBe('');
    await expect(page.getByTestId('copy-output')).toBeDisabled();
    await expect(page.getByTestId('empty-state')).toBeVisible();
  });
});
