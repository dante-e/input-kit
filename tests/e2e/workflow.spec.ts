import { expect, test, type Page } from '@playwright/test';

async function installClipboardSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store: { text: string | null } = { text: null };
    (window as unknown as { __copiedText: () => string | null }).__copiedText = () => store.text;
    const clipboardStub = {
      writeText: async (text: string): Promise<void> => {
        store.text = text;
      },
      readText: async (): Promise<string> => store.text ?? '',
    };
    Object.defineProperty(navigator, 'clipboard', {
      value: clipboardStub,
      configurable: true,
    });
  });
}

async function getCopiedText(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    (window as unknown as { __copiedText: () => string | null }).__copiedText(),
  );
}

async function waitForCopyReady(page: Page): Promise<void> {
  await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
}

test('the README link opens the payment example on a narrow screen', async ({ page }) => {
  await installClipboardSpy(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#example');
  const output = page.getByTestId('output-preview');
  await expect(output).toBeVisible();
  await output.getByText('ORD-8841', { exact: true }).first().click();
  await page.getByTestId('toggle-collapse-repeats').check();
  await waitForCopyReady(page);
  await page.getByTestId('copy-output').click();
  await expect(page.getByTestId('copy-output')).toHaveText('Copied');
  const copied = await getCopiedText(page);
  expect(copied).toContain('INFO retry order=ORDER_1 email=EMAIL_1  [2 occurrences]');
  expect(copied).toContain('"orderId":"ORDER_1"');
  expect(copied).not.toContain('ORD-8841');
});

test('the production page links to its source and preview image', async ({ page, request }) => {
  await page.goto('/');
  const site = 'https://dante-e.github.io/input-kit/';
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', site);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', site);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', site + 'input-kit.png');
  const image = await request.get('/input-kit.png');
  expect(image.ok()).toBe(true);
  expect(image.headers()['content-type']).toContain('image/png');
  await page.getByTestId('more-options-btn').click();
  await expect(page.getByRole('menuitem', { name: 'GitHub' })).toHaveAttribute(
    'href', 'https://github.com/dante-e/input-kit',
  );
});

test.describe('Input Kit core workflows', () => {
  test.beforeEach(async ({ page }) => {
    await installClipboardSpy(page);
    await page.goto('/');
  });

  test('Stage 1 exit test: unchanged raw whitespace copies verbatim', async ({ page }) => {
    const raw = 'alpha\tbeta   \n\n\ngamma  \n\tdelta\n';
    const editor = page.getByTestId('input-editor');
    await editor.fill(raw);
    await waitForCopyReady(page);

    const preview = await page.getByTestId('output-preview').textContent();
    expect(preview).toBe(raw);

    await page.getByTestId('copy-output').click();
    await expect(page.getByTestId('copy-output')).toHaveText('Copied');
    expect(await getCopiedText(page)).toBe(raw);
  });

  test('Payment example full flow and label stability on reorder', async ({ page }) => {
    await page.getByTestId('try-example').click();
    await waitForCopyReady(page);

    // Inspect findings and mask ORD-8841
    await page.getByTestId('summary-btn').click();
    const panel = page.getByTestId('review-panel');
    await expect(panel).toBeVisible();

    const ordRow = panel.locator('.fpop-finding-row').filter({ hasText: 'ORD-8841' });
    await expect(ordRow).toBeVisible();
    await ordRow.getByTestId('decision-mask').click();
    await waitForCopyReady(page);

    // Close inspector and enable Collapse repeats
    await page.getByTestId('review-panel-close').click();
    await expect(panel).toBeHidden();

    await page.getByTestId('toggle-collapse-repeats').check();
    await waitForCopyReady(page);

    const expectedOutput = [
      '## Service log',
      '```text',
      'INFO retry order=ORDER_1 email=EMAIL_1  [2 occurrences]',
      'ERROR order=ORDER_1 payment timeout',
      '```',
      '',
      '## API response',
      '```json',
      '{"orderId":"ORDER_1","email":"EMAIL_1","payment":{"result":"timeout"}}',
      '```',
    ].join('\n');

    const previewText = await page.getByTestId('output-preview').textContent();
    expect(previewText).toBe(expectedOutput);
    expect(previewText).not.toContain('ORD-8841');
    expect(previewText).not.toContain('maya@example.com');

    // Copy matches preview verbatim
    await page.getByTestId('copy-output').click();
    expect(await getCopiedText(page)).toBe(expectedOutput);

    // Reorder sources via drag-and-drop: API response first, Service log second -> labels stay ORDER_1 and EMAIL_1
    const firstTab = page.getByTestId('source-item-0');
    const secondTab = page.getByTestId('source-item-1');
    const firstBox = await firstTab.boundingBox();
    if (!firstBox) throw new Error('Expected first tab bounding box');
    await secondTab.dragTo(firstTab, {
      targetPosition: { x: 4, y: firstBox.height / 2 },
    });
    await waitForCopyReady(page);

    const reorderedText = await page.getByTestId('output-preview').textContent();
    const expectedReordered = [
      '## API response',
      '```json',
      '{"orderId":"ORDER_1","email":"EMAIL_1","payment":{"result":"timeout"}}',
      '```',
      '',
      '## Service log',
      '```text',
      'INFO retry order=ORDER_1 email=EMAIL_1  [2 occurrences]',
      'ERROR order=ORDER_1 payment timeout',
      '```',
    ].join('\n');

    expect(reorderedText).toBe(expectedReordered);
    expect(reorderedText).not.toContain('ORD-8841');
    expect(reorderedText).not.toContain('maya@example.com');
  });

  test('benign input shows "No matches found" and never "all safe"', async ({ page }) => {
    await page.getByTestId('input-editor').fill('hello world 123');
    await waitForCopyReady(page);

    await expect(page.getByTestId('summary-btn')).toHaveText('No matches found');
    const bodyText = await page.locator('body').innerText();
    expect(bodyText.toLowerCase()).not.toContain('all safe');
  });

  test('selection Mask everywhere and custom field rule without regex', async ({ page }) => {
    const sample = 'customer=ACME-99 status=ok\ncustomer=ACME-99 tenant_secret=topsecret1\n';
    const editor = page.getByTestId('input-editor');
    await editor.fill(sample);
    await waitForCopyReady(page);

    // Select "ACME-99" inside textarea
    const start = sample.indexOf('ACME-99');
    const end = start + 'ACME-99'.length;
    await editor.evaluate(
      (el, range) => {
        const ta = el as HTMLTextAreaElement;
        ta.focus();
        ta.setSelectionRange(range.start, range.end);
        ta.dispatchEvent(new Event('select', { bubbles: true }));
      },
      { start, end },
    );

    const maskBtn = page.getByTestId('mask-everywhere-btn');
    await expect(maskBtn).toBeEnabled();
    await expect(maskBtn).toContainText('2×');
    await maskBtn.click();
    await waitForCopyReady(page);

    const afterLiteral = await page.getByTestId('output-preview').textContent();
    expect(afterLiteral).not.toContain('ACME-99');
    expect(afterLiteral).toContain('VALUE_1');

    // Add a custom field rule without regex
    await page.getByTestId('add-mask-rule-btn').click();
    await page.getByTestId('custom-field-input').fill('tenant_secret');
    await page.getByTestId('custom-field-prefix').fill('TENANT');
    await page.getByTestId('add-custom-field-btn').click();
    await waitForCopyReady(page);

    const afterField = await page.getByTestId('output-preview').textContent();
    expect(afterField).not.toContain('topsecret1');
    expect(afterField).toContain('TENANT_1');

    // Direct 1-click toggle: clicking masked VALUE_1 immediately restores ACME-99; clicking kept ACME-99 re-masks it
    const valueToken = page.getByTestId('output-preview').locator('mark.hl-masked', { hasText: 'VALUE_1' }).first();
    await valueToken.click();
    await waitForCopyReady(page);
    expect(await page.getByTestId('output-preview').textContent()).toContain('ACME-99');

    const keptToken = page.getByTestId('output-preview').locator('mark.hl-kept', { hasText: 'ACME-99' }).first();
    await keptToken.click();
    await waitForCopyReady(page);
    expect(await page.getByTestId('output-preview').textContent()).toContain('VALUE_1');

    // Rename VALUE_1 -> CUSTOMER_CODE from the compact summary popover
    await page.getByTestId('summary-btn').click();
    const labelInput = page.getByTestId('review-panel').locator('input.fpop-label-input').first();
    await expect(labelInput).toBeVisible();
    const valueLabelInput = page.getByTestId('review-panel').locator('input.fpop-label-input[aria-label="Label for ACME-99"]');
    await valueLabelInput.fill('CUSTOMER_CODE');
    await valueLabelInput.press('Enter');
    await waitForCopyReady(page);

    const afterRename = await page.getByTestId('output-preview').textContent();
    expect(afterRename).toContain('CUSTOMER_CODE');
    expect(afterRename).not.toContain('VALUE_1');
  });

  test('paste scoping keeps input pastes local and global paste adds a new source', async ({
    page,
  }) => {
    await page.getByTestId('input-editor').fill('first source content');
    await waitForCopyReady(page);
    await expect(page.locator('[data-testid^="source-item-"]')).toHaveCount(1);

    // Dispatch paste inside source rename input -> must NOT be prevented or add a new source
    await page.getByTestId('source-rename-btn').click();
    const renameInput = page.getByTestId('source-rename-input');
    await expect(renameInput).toBeVisible();

    const renamePrevented = await renameInput.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'renamed-source');
      const evt = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      if (!evt.clipboardData || !evt.clipboardData.getData('text/plain')) {
        Object.defineProperty(evt, 'clipboardData', { value: dt });
      }
      el.dispatchEvent(evt);
      return evt.defaultPrevented;
    });
    expect(renamePrevented).toBe(false);
    await expect(page.locator('[data-testid^="source-item-"]')).toHaveCount(1);
    await renameInput.press('Escape');

    // Dispatch paste inside custom literal input -> must NOT be prevented or add a new source
    await page.getByTestId('add-mask-rule-btn').click();
    const customInput = page.getByTestId('custom-literal-input');
    const customPrevented = await customInput.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'literal-value');
      const evt = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      if (!evt.clipboardData || !evt.clipboardData.getData('text/plain')) {
        Object.defineProperty(evt, 'clipboardData', { value: dt });
      }
      el.dispatchEvent(evt);
      return evt.defaultPrevented;
    });
    expect(customPrevented).toBe(false);
    await expect(page.locator('[data-testid^="source-item-"]')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Global paste outside editable elements -> prevented and adds a second source
    const globalPrevented = await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'second pasted source');
      const evt = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      if (!evt.clipboardData || !evt.clipboardData.getData('text/plain')) {
        Object.defineProperty(evt, 'clipboardData', { value: dt });
      }
      document.body.dispatchEvent(evt);
      return evt.defaultPrevented;
    });
    expect(globalPrevented).toBe(true);
    await expect(page.locator('[data-testid^="source-item-"]')).toHaveCount(2);
    await waitForCopyReady(page);
    expect(await page.getByTestId('output-preview').textContent()).toContain('second pasted source');
  });

  test('exclude, remove, restore, undo, and Markdown vs Plain text toggle', async ({ page }) => {
    await page.getByTestId('try-example').click();
    await waitForCopyReady(page);

    // Switch output format to Plain text
    await page.getByTestId('format-plain').click();
    await waitForCopyReady(page);
    const plainText = await page.getByTestId('output-preview').textContent();
    expect(plainText).toContain('=== Service log ===');
    expect(plainText).toContain('=== API response ===');
    expect(plainText).not.toContain('```json');

    // Switch back to Markdown
    await page.getByTestId('format-markdown').click();
    await waitForCopyReady(page);
    expect(await page.getByTestId('output-preview').textContent()).toContain('## Service log');

    // Exclude API response
    const apiTab = page.getByTestId('source-item-1');
    await apiTab.hover();
    await apiTab.getByTestId('source-toggle-exclude').click();
    await waitForCopyReady(page);
    const excludedOut = await page.getByTestId('output-preview').textContent();
    expect(excludedOut).not.toContain('orderId');

    // Undo restores inclusion
    await page.getByTestId('undo-btn').click();
    await waitForCopyReady(page);
    expect(await page.getByTestId('output-preview').textContent()).toContain('orderId');

    // Remove API response -> Restore brings it back
    await page.getByTestId('source-item-1').hover();
    await page.getByTestId('source-item-1').getByTestId('source-remove').click();
    await waitForCopyReady(page);
    expect(await page.getByTestId('output-preview').textContent()).not.toContain('orderId');

    const restoreBtn = page.getByTestId('restore-source-btn');
    await expect(restoreBtn).toBeVisible();
    await restoreBtn.click();
    await waitForCopyReady(page);
    expect(await page.getByTestId('output-preview').textContent()).toContain('orderId');
  });

  test('file upload masks sensitive filename, warns on .env, and skips binary file', async ({ page }) => {
    await page.getByTestId('file-input').setInputFiles([
      {
        name: 'maya@example.com.log',
        mimeType: 'text/plain',
        buffer: Buffer.from('INFO request started\n'),
      },
      {
        name: '.env',
        mimeType: 'text/plain',
        buffer: Buffer.from('APP_ENV=staging\n'),
      },
      {
        name: 'dump.bin',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02]),
      },
    ]);

    await waitForCopyReady(page);

    // Binary file skip notice and .env warning both reported
    const notices = page.getByTestId('notice-list');
    await expect(notices).toBeVisible();
    await expect(notices).toContainText('dump.bin');
    await expect(notices).toContainText('.env');

    // Email in filename is masked in output heading
    const output = await page.getByTestId('output-preview').textContent();
    expect(output).not.toContain('maya@example.com');
    expect(output).toContain('EMAIL_1.log');
  });

  test('narrow screen tabs keep Copy output visible and Escape closes overlays', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByTestId('try-example').click();
    await waitForCopyReady(page);

    const copyBtn = page.getByTestId('copy-output');
    await expect(copyBtn).toBeVisible();

    await page.getByTestId('mobile-tab-output').click();
    await expect(page.getByTestId('output-preview')).toBeVisible();
    await expect(copyBtn).toBeVisible();

    await page.getByTestId('mobile-tab-input').click();
    await expect(page.getByTestId('input-editor')).toBeVisible();
    await expect(copyBtn).toBeVisible();

    // Escape closes review panel
    await page.getByTestId('summary-btn').click();
    await expect(page.getByTestId('review-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('review-panel')).toBeHidden();

    // Escape closes user guide modal
    await page.getByTestId('more-options-btn').click();
    await page.getByTestId('menu-user-guide').click();
    await expect(page.getByTestId('guide-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('guide-modal')).toBeHidden();
  });
});
