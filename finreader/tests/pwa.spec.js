import { test, expect } from '@playwright/test';

test.describe('PWA', () => {
  test('manifest 可访问且字段完整', async ({ page }) => {
    await page.goto('/index.html');
    const href = await page.locator('link[rel=manifest]').getAttribute('href');
    const res = await page.request.get(new URL(href, 'http://127.0.0.1:8765/index.html').href);
    expect(res.ok()).toBe(true);
    const manifest = await res.json();
    expect(manifest.name).toBe('财报阅读器');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  });

  test('SW 在 localhost 注册并缓存 shell', async ({ page }) => {
    await page.goto('http://localhost:8765/index.html');
    await page.waitForFunction(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return !!reg?.active;
    }, null, { timeout: 20000 });

    // shell 进入缓存（缓存写入对页面可见有延迟，轮询断言）
    const cachedPaths = () => page.evaluate(async () => {
      const keys = await caches.keys();
      const name = keys.find((k) => k.startsWith('finreader-'));
      if (!name) return [];
      const reqs = await (await caches.open(name)).keys();
      return reqs.map((r) => new URL(r.url).pathname);
    });
    await expect.poll(cachedPaths, { timeout: 15000 }).toEqual(
      expect.arrayContaining([expect.stringContaining('/js/app.js'), expect.stringContaining('/data/glossary.json')])
    );

    // 二次加载可用（离线 shell 由 cache-first 提供）
    await page.reload();
    await expect(page.locator('#tabbar')).toBeVisible();
  });
});
