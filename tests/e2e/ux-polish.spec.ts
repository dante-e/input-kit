import { expect, test, type Locator } from '@playwright/test';

async function box(locator: Locator) {
  const result = await locator.boundingBox();
  if (!result) throw new Error('Element is not visible');
  return result;
}

test('toolbars fit and are easy to tap on a 360px phone @smoke', async ({ page }) => {
  const width = 360;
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
