import { readdirSync } from 'node:fs';
import { expect, test, type Page, type Request } from '@playwright/test';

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

test.describe('Input Kit privacy and security guarantees', () => {
  test('the payment example makes no network requests after page load', async ({ page }) => {
    await installClipboardSpy(page);
    await page.goto('/');
    await expect(page.getByTestId('try-example')).toBeVisible();

    const csp = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'none'");

    const attemptedRequests: string[] = [];
    await page.route('**/*', async (route) => {
      attemptedRequests.push(route.request().url());
      await route.abort();
    });

    await page.getByTestId('try-example').click();
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });

    await page.getByTestId('summary-btn').click();
    const custRow = page.getByTestId('review-panel').locator('.fpop-finding-row').filter({
      hasText: 'CUST-8841',
    });
    await custRow.getByTestId('decision-keep').click();
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
    await custRow.getByTestId('decision-mask').click();
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });

    await page.getByTestId('toggle-collapse-repeats').check();
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });

    await page.getByTestId('copy-output').click();
    await expect(page.getByTestId('copy-output')).toHaveText('Copied');

    expect(attemptedRequests).toEqual([]);
  });

  test('large imports can fetch only the worker script, including after Clear @smoke', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('try-example')).toBeVisible();

    const worker = readdirSync('dist/assets').find(name => /^processor\.worker-.*\.js$/.test(name));
    expect(worker).toBeDefined();
    const workerUrl = new URL(`assets/${worker}`, page.url()).href;
    const requests: Request[] = [];
    page.context().on('request', request => requests.push(request));

    for (const marker of ['before-clear', 'after-clear']) {
      await page.getByTestId('file-input').setInputFiles({
        name: `private-${marker}.log`,
        mimeType: 'text/plain',
        buffer: Buffer.from(`INFO private-${marker} payment started\n`.repeat(2500)),
      });
      await expect(page.getByTestId('copy-output')).toBeEnabled();
      await expect(page.getByTestId('output-preview')).toContainText(`INFO private-${marker}`);
      await page.getByTestId('more-options-btn').click();
      await page.getByTestId('menu-clear').click();
      await expect(page.getByTestId('empty-state')).toBeVisible();
    }

    // The second worker can use the browser cache.
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.method()).toBe('GET');
      expect(request.url()).toBe(workerUrl);
      expect(request.postData()).toBeNull();
      expect(JSON.stringify(await request.allHeaders())).not.toContain('private-');
    }
  });

  test('downloads the model once, and a small paste works offline, also after Clear', async ({ page, context }) => {
    const scripts: string[] = [];
    context.on('request', (request) => {
      if (request.url().endsWith('.js')) scripts.push(new URL(request.url()).pathname);
    });
    await page.goto('/');
    await expect(page.getByTestId('try-example')).toBeVisible();
    await expect.poll(() => scripts.filter((path) => path.includes('processor.worker-')).length).toBe(1);
    await page.getByTestId('input-editor').fill('email=first@example.com');
    await expect(page.getByTestId('output-preview')).toContainText('EMAIL_1');
    await context.setOffline(true);
    await page.getByTestId('more-options-btn').click();
    await page.getByTestId('menu-clear').click();
    await page.getByTestId('input-editor').fill('email=second@example.com');
    await expect(page.getByTestId('output-preview')).toContainText('EMAIL_1');
    expect(scripts.filter((path) => path.includes('pipeline-'))).toEqual([]);
    expect(scripts.filter((path) => path.includes('processor.worker-'))).toHaveLength(1);
  });

  test('still masks when the worker script cannot load', async ({ page }) => {
    await page.route(/processor\.worker-/, (route) => route.abort());
    await page.goto('/');
    await page.getByTestId('input-editor').fill('email=maya@example.com');
    await expect(page.getByTestId('output-preview')).toContainText('EMAIL_1');
    await expect(page.getByTestId('output-preview')).not.toContainText('maya');
  });

  test('no secrets stored in localStorage, sessionStorage, cookies, or URL', async ({ page }) => {
    await page.goto('/');
    const apiSecret = 'sk-live-secret1234567890123456';
    const email = 'maya@example.com';

    await page.getByTestId('input-editor').fill(`Authorization: Bearer ${apiSecret}\nuser=${email}`);
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });

    const output = await page.getByTestId('output-preview').textContent();
    expect(output).not.toContain(apiSecret);
    expect(output).not.toContain(email);

    const hygiene = await page.evaluate(() => ({
      localLen: localStorage.length,
      sessionLen: sessionStorage.length,
      cookie: document.cookie,
      href: window.location.href,
    }));

    expect(hygiene.localLen).toBe(0);
    expect(hygiene.sessionLen).toBe(0);
    expect(hygiene.cookie).toBe('');
    expect(hygiene.href).not.toContain(apiSecret);
    expect(hygiene.href).not.toContain(email);
  });

  test('hostile HTML, Markdown fences, and ANSI escapes never execute', async ({ page }) => {
    await page.goto('/');
    const hostile = [
      '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>',
      '````markdown',
      '\u001b[31mRED ALERT\u001b[0m',
      '````',
    ].join('\n');

    await page.getByTestId('input-editor').fill(hostile);
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });

    const xssFlag = await page.evaluate(
      () => (window as unknown as { __xss?: number }).__xss,
    );
    expect(xssFlag).toBeUndefined();

    const previewEl = page.getByTestId('output-preview');
    expect(await previewEl.locator('script').count()).toBe(0);
    expect(await previewEl.locator('img').count()).toBe(0);

    const text = await previewEl.textContent();
    expect(text).toContain('<img src=x onerror="window.__xss=1">');
    expect(text).toContain('RED ALERT');
  });

  test('Clear resets sources, output, findings, and session replacement map', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('input-editor').fill('first=first@example.com');
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
    expect(await page.getByTestId('output-preview').textContent()).toContain('EMAIL_1');

    // Clear workspace via More menu
    await page.getByTestId('more-options-btn').click();
    await page.getByTestId('menu-clear').click();

    await expect(page.getByTestId('empty-state')).toBeVisible();
    await expect(page.getByTestId('copy-output')).toBeDisabled();
    expect(await page.getByTestId('output-preview').textContent()).toBe('');

    // Subsequent distinct email starts fresh at EMAIL_1 (map was cleared)
    await page.getByTestId('input-editor').fill('second=second@example.com');
    await expect(page.getByTestId('copy-output')).toBeEnabled({ timeout: 10000 });
    const nextOut = await page.getByTestId('output-preview').textContent();
    expect(nextOut).toContain('EMAIL_1');
    expect(nextOut).not.toContain('EMAIL_2');
  });
});
