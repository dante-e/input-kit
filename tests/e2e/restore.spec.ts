import { expect, test, type Page } from '@playwright/test';

const REPLY = 'Order `ORDER_1` timed out. Email EMAIL_1.';

async function openExample(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let text = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          text = value;
        },
        readText: async () => text,
      },
    });
  });
  await page.goto('/#example');
  await expect(page.getByTestId('copy-output')).toBeEnabled();
  // Mask the order as well, whether or not that happens by default.
  await page.getByTestId('summary-btn').click();
  const maskAll = page.getByTestId('mask-all-btn');
  if (await maskAll.isEnabled()) await maskAll.click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('output-preview')).toContainText('ORDER_1');
  await expect(page.getByTestId('copy-output')).toBeEnabled();
}

async function pasteOutsideFields(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => value } });
    document.body.dispatchEvent(event);
  }, text);
}

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test('a pasted reply opens with the real values', async ({ page }) => {
  await openExample(page);
  await page.getByTestId('copy-output').click();
  await expect(page.getByTestId('copy-output')).toHaveText('Copied');

  await pasteOutsideFields(page, REPLY);
  const result = page.getByTestId('reply-result');
  await expect(result).toHaveText('Order `ORD-8841` timed out. Email maya@example.com.');
  await expect(result.locator('mark')).toHaveCount(2);
  await expect(page.getByTestId('reply-status')).toContainText('2 values restored');

  await page.getByTestId('reply-copy').click();
  await expect(page.getByTestId('reply-copy')).toHaveText('Copied');
  expect(await clipboard(page)).toBe('Order `ORD-8841` timed out. Email maya@example.com.');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('reply-modal')).toBeHidden();
  await expect(page.locator('.source-tab')).toHaveCount(2);
  // The dialog does not leave real values in the page.
  expect(await result.textContent()).toBe('');
});

test('Paste reply reads the clipboard or opens an empty field', async ({ page }) => {
  await openExample(page);
  await page.getByTestId('copy-output').click();
  // The clipboard still holds the output, which is not a reply.
  await page.getByTestId('paste-reply-btn').click();
  await expect(page.getByTestId('reply-input')).toBeFocused();
  await page.getByTestId('reply-input').fill(REPLY);
  await expect(page.getByTestId('reply-result')).toContainText('ORD-8841');
  await page.getByTestId('reply-close').click();

  await page.evaluate((text) => navigator.clipboard.writeText(text), REPLY);
  await page.getByTestId('paste-reply-btn').click();
  await expect(page.getByTestId('reply-result')).toContainText('ORD-8841');
  await page.getByTestId('reply-another').click();
  await expect(page.getByTestId('reply-input')).toHaveValue('');
});

test('text without labels, and a second log, are still inputs', async ({ page }) => {
  await openExample(page);
  await page.getByTestId('copy-output').click();
  await pasteOutsideFields(page, 'INFO next log line');
  await expect(page.locator('.source-tab')).toHaveCount(3);

  await expect(page.getByTestId('copy-output')).toBeEnabled();
  await pasteOutsideFields(page, 'WARN already masked ORDER_1');
  await expect(page.getByTestId('reply-modal')).toBeVisible();
  await page.getByTestId('reply-add-input').click();
  await expect(page.getByTestId('reply-modal')).toBeHidden();
  await expect(page.locator('.source-tab')).toHaveCount(4);
});

test('Clear forgets the values', async ({ page }) => {
  await openExample(page);
  await page.getByTestId('copy-output').click();
  await page.getByTestId('more-options-btn').click();
  await page.getByTestId('menu-clear').click();
  await expect(page.getByTestId('paste-reply-btn')).toBeHidden();

  await page.getByTestId('more-options-btn').click();
  await page.getByTestId('menu-paste-reply').click();
  await page.getByTestId('reply-input').fill(REPLY);
  await expect(page.getByTestId('reply-result')).toHaveText(REPLY);
  await expect(page.getByTestId('reply-status')).toHaveText('No labels found');
});

test('the reply dialog fits on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openExample(page);
  await page.getByTestId('more-options-btn').click();
  await page.getByTestId('menu-paste-reply').click();
  await page.getByTestId('reply-input').fill(REPLY);
  const copy = await page.getByTestId('reply-copy').boundingBox();
  expect(copy!.x + copy!.width).toBeLessThanOrEqual(360);
  expect(copy!.height).toBeGreaterThanOrEqual(32);
});
