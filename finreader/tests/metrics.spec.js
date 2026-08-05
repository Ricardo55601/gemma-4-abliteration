import { test, expect } from '@playwright/test';
import { seedSettings } from './helpers.mjs';

test.describe('指标查询（EDGAR mock）', () => {
  test('AAPL 年度：数值、同比、利润率、图表', async ({ page }) => {
    await seedSettings(page);
    await page.goto('/index.html');
    await page.locator('#tabbar .tab[data-view=metrics]').click();
    await page.locator('#ticker-input').fill('AAPL');
    await page.locator('#metrics-fetch').click();

    await expect(page.locator('#metrics-status')).toContainText('Apple Inc.', { timeout: 15000 });

    const revenueBlock = page.locator('.metric-block', { hasText: '营业收入' });
    await expect(revenueBlock).toBeVisible();
    // FY2024 营收 2000 亿；同比 = 200/180-1 = +11.1%
    const fy2024 = revenueBlock.locator('tbody tr', { hasText: 'FY2024' });
    await expect(fy2024).toContainText('2,000 亿');
    await expect(fy2024).toContainText('+11.1%');
    // 重述生效：FY2022 用 10-K/A 修正后的 1500 亿（同比 = 150/120-1 = +25.0%）
    const fy2022 = revenueBlock.locator('tbody tr', { hasText: 'FY2022' });
    await expect(fy2022).toContainText('1,500 亿');
    await expect(fy2022).toContainText('+25.0%');

    // 净利润块：FY2024 利润率 = 50/200 = 25.0%
    const netBlock = page.locator('.metric-block', { hasText: '净利润' });
    await expect(netBlock.locator('tbody tr', { hasText: 'FY2024' })).toContainText('25.0%');

    // 图表 canvas 已渲染
    const chart = revenueBlock.locator('canvas.metric-chart');
    await expect(chart).toBeVisible();
    expect(await chart.evaluate((c) => c.width)).toBeGreaterThan(0);
  });

  test('季度模式：Q4 推导行有标注', async ({ page }) => {
    await seedSettings(page);
    await page.goto('/index.html');
    await page.locator('#tabbar .tab[data-view=metrics]').click();
    await page.locator('#ticker-input').fill('AAPL');
    await page.locator('#metrics-fetch').click();
    await expect(page.locator('#metrics-status')).toContainText('Apple Inc.', { timeout: 15000 });

    await page.locator('#period-mode .seg-btn[data-mode=quarterly]').click();

    const revenueBlock = page.locator('.metric-block', { hasText: '营业收入' });
    // Q4 = 200 - (45+48+52) = 550 亿，带「推导」徽标
    const q4 = revenueBlock.locator('tbody tr', { hasText: '2024Q4' });
    await expect(q4).toContainText('550 亿');
    await expect(q4.locator('.badge')).toHaveText('推导');
    // 环比：Q3 → 52/48-1 = +8.3%
    await expect(revenueBlock.locator('tbody tr', { hasText: '2024Q3' })).toContainText('+8.3%');
  });

  test('未知代码给出中文错误', async ({ page }) => {
    await seedSettings(page);
    await page.goto('/index.html');
    await page.locator('#tabbar .tab[data-view=metrics]').click();
    await page.locator('#ticker-input').fill('NOPE');
    await page.locator('#metrics-fetch').click();
    await expect(page.locator('#metrics-status')).toContainText('找不到代码 NOPE');
  });
});
