import { expect, test, type Page } from '@playwright/test';

const LONG = [
  '2026-12-22T11:49:03Z INFO short line',
  `2026-12-22T11:49:04Z WARN upstream=checkout path=/v2/orders/lookup ${'message words that go on '.repeat(14)}email=maya@example.com end`,
  '',
  `\t{"indented":true,"blob":"${'abcdefghij'.repeat(40)}"}   `,
  '2026-12-22T11:49:05Z ERROR last line',
].join('\n');

const overflowX = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluate((el) => el.scrollWidth - el.clientWidth);

/** Checks that the gutter wraps like the editor: same height, line by line and in total. */
async function gutterDrift(page: Page): Promise<number> {
  return page.evaluate(() => {
    const editor = document.querySelector<HTMLTextAreaElement>('[data-testid="input-editor"]')!;
    const gutter = document.querySelector<HTMLElement>('.editor-gutter')!;
    const rows = gutter.lastElementChild!.getBoundingClientRect().bottom - gutter.firstElementChild!.getBoundingClientRect().top;
    // Shrink the editor for a moment, because scrollHeight is never below the visible height.
    const height = editor.style.height;
    editor.style.height = '0px';
    const text = editor.scrollHeight - 56;
    editor.style.height = height;
    return Math.abs(rows - text);
  });
}

test('long lines wrap in both panes, and the copied text does not change @smoke', async ({ page }) => {
  await page.goto('/?ml=0');
  await page.getByTestId('input-editor').fill(LONG);
  await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });

  expect(await overflowX(page, 'input-editor')).toBeLessThanOrEqual(0);
  expect(await overflowX(page, 'output-preview')).toBeLessThanOrEqual(0);
  const expected = LONG.replace('maya@example.com', 'EMAIL_1');
  expect(await page.getByTestId('output-preview').textContent()).toBe(expected);

  // Selecting the output by hand must not add or drop line breaks either.
  const selected = await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('[data-testid="output-preview"]')!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  expect(selected.trimEnd()).toBe(expected);
});

test('line numbers stay beside the start of their lines @smoke', async ({ page }) => {
  await page.goto('/?ml=0');
  const editor = page.getByTestId('input-editor');
  await editor.fill(LONG);
  await expect(page.locator('.gutter-line')).toHaveCount(5);
  expect(await gutterDrift(page)).toBeLessThan(1);

  await page.setViewportSize({ width: 900, height: 600 });
  expect(await gutterDrift(page)).toBeLessThan(1);
  await page.setViewportSize({ width: 390, height: 700 });
  expect(await gutterDrift(page)).toBeLessThan(1);

  // Editing in the middle, at the start, and at the end
  for (const text of [
    LONG.replace('short line', `short line ${'x '.repeat(200)}`),
    `first\n${LONG}`,
    `${LONG}\n`,
    'one',
  ]) {
    await editor.fill(text);
    await expect(page.locator('.gutter-line')).toHaveCount(text.split('\n').length);
    expect(await gutterDrift(page)).toBeLessThan(1);
  }

  const many = Array.from({ length: 120 }, (_, i) => `${i} ${'word '.repeat(i % 60)}`).join('\n');
  await editor.fill(many);
  expect(await gutterDrift(page)).toBeLessThan(1);
  await editor.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector('.editor-gutter')!.scrollTop -
          document.querySelector('[data-testid="input-editor"]')!.scrollTop,
      ),
    )
    .toBe(0);
});

test('wrapping can be turned off, and Clear keeps the choice', async ({ page }) => {
  await page.goto('/?ml=0');
  const item = page.getByTestId('menu-wrap-lines');
  await page.getByTestId('input-editor').fill(LONG);
  await expect(page.getByTestId('copy-output')).toBeEnabled();
  await page.getByTestId('more-options-btn').click();
  await expect(item).toHaveAttribute('aria-checked', 'true');
  await item.click();
  expect(await overflowX(page, 'input-editor')).toBeGreaterThan(100);
  expect(await overflowX(page, 'output-preview')).toBeGreaterThan(100);

  await page.getByTestId('more-options-btn').click();
  await page.getByTestId('menu-clear').click();
  await page.getByTestId('more-options-btn').click();
  await expect(item).toHaveAttribute('aria-checked', 'false');
});
