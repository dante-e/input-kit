import { expect, test, type Locator } from '@playwright/test';

async function box(locator: Locator) {
  const result = await locator.boundingBox();
  if (!result) throw new Error('Element is not visible');
  return result;
}

test('a repeated value takes one row in the unresolved list', async ({ page }) => {
  await page.goto('/');
  await page
    .getByTestId('input-editor')
    .fill('retry order=ORD-8841\nretry order=ORD-8841\ntimeout order=ORD-8841\nok order=ORD-9001');
  await expect(page.getByTestId('copy-output')).toBeEnabled();
  await page.getByTestId('summary-btn').click();

  const rows = page.getByTestId('unresolved-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('ORD-8841');
  await expect(rows.nth(0)).toContainText('3×');
  await expect(rows.nth(1)).toContainText('ORD-9001');
  await expect(rows.nth(1)).not.toContainText('1×');
});

for (const width of [360, 390]) {
  test(`toolbars fit and are easy to tap on a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto('/#example');
    await expect(page.getByTestId('copy-output')).toBeEnabled();

    const txt = await box(page.getByRole('button', { name: 'TXT', exact: true }));
    expect(txt.x + txt.width).toBeLessThanOrEqual(width - 6);
    expect(txt.height).toBeGreaterThanOrEqual(32);

    const summary = await box(page.getByTestId('summary-btn'));
    const filters = await box(page.getByTestId('more-filters-btn'));
    const copy = await box(page.getByTestId('copy-output'));
    expect(summary.x + summary.width).toBeLessThanOrEqual(filters.x);
    expect(copy.x + copy.width).toBeLessThanOrEqual(width);
    expect(copy.height).toBeGreaterThanOrEqual(32);

    await page.getByTestId('mobile-tab-input').click();
    const tabs = await box(page.locator('.source-tabs'));
    const actions = await box(page.locator('.input-header-right'));
    expect(tabs.y + tabs.height).toBeLessThanOrEqual(actions.y);
    const tabActions = await box(page.locator('.source-tab.is-active .tab-actions'));
    const remove = await box(page.locator('.source-tab.is-active .tab-act').last());
    expect(Math.min(remove.width, remove.height)).toBeGreaterThanOrEqual(32);
    expect(remove.x + remove.width).toBeLessThanOrEqual(tabActions.x + tabActions.width + 1);
  });
}
