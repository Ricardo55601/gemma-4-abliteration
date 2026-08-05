import { test, expect } from '@playwright/test';
import { seedSettings, openSamplePdf } from './helpers.mjs';

test.describe('PDF 阅读器', () => {
  test('上传并渲染夹具 10-K', async ({ page }) => {
    await seedSettings(page);
    await openSamplePdf(page);

    // 页数指示
    await expect(page.locator('#page-total')).toHaveText('3');
    await expect(page.locator('#page-jump')).toHaveValue('1');

    // 首页 canvas 已渲染且有尺寸
    const canvas = page.locator('#pdf-pages .page canvas').first();
    const box = await canvas.boundingBox();
    expect(box.width).toBeGreaterThan(100);
    expect(box.height).toBeGreaterThan(100);

    // text layer 含封面文字
    await expect(page.locator('.textLayer').first()).toContainText('EXAMPLE TECH INC');
  });

  test('滚动到第 3 页并渲染利润表', async ({ page }) => {
    await seedSettings(page);
    await openSamplePdf(page);

    await page.locator('#page-jump').fill('3');
    await page.locator('#page-jump').dispatchEvent('change');
    const page3 = page.locator('#pdf-pages .page[data-page="3"]');
    await expect(page3.locator('canvas')).toBeVisible({ timeout: 15000 });
    await expect(page3.locator('.textLayer')).toContainText('CONSOLIDATED STATEMENTS OF OPERATIONS', { timeout: 15000 });
    await expect(page.locator('#page-jump')).toHaveValue('3');
  });

  test('缩放会重新渲染', async ({ page }) => {
    await seedSettings(page);
    await openSamplePdf(page);

    const before = (await page.locator('#pdf-pages .page').first().boundingBox()).width;
    await page.locator('#zoom-in').click();
    await expect
      .poll(async () => (await page.locator('#pdf-pages .page').first().boundingBox()).width)
      .toBeGreaterThan(before * 1.1);
    await page.locator('#pdf-pages .page canvas').first().waitFor({ timeout: 15000 });
  });
});
