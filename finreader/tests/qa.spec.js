import { test, expect } from '@playwright/test';
import { seedSettings, openSamplePdf, mockRequests } from './helpers.mjs';

test.describe('问答', () => {
  test('检索报表页、流式渲染、引用页码可跳转', async ({ page }) => {
    const tag = await seedSettings(page);
    await openSamplePdf(page);

    // 等页文本抽取完成（问答索引就绪）
    await page.waitForFunction(() => window.__finreaderTextReady === true, null, { timeout: 20000 })
      .catch(() => {}); // 若未暴露标记则直接继续，下面的断言仍会等待

    await page.locator('#tabbar .tab[data-view=qa]').click();
    await page.locator('#qa-input').fill('这份财报的营收是多少？');
    await page.locator('#qa-send').click();

    const bubble = page.locator('.msg.assistant').last();
    // 流式：先出现部分内容，最终完整
    await expect(bubble).toContainText('模拟回答', { timeout: 15000 });
    await expect(bubble).toContainText('同比增长 11%', { timeout: 15000 });

    // 请求体包含检索到的利润表页文本（中→英映射：营收→revenue）
    const reqs = await mockRequests(page, tag);
    const llmReq = reqs.filter((r) => r.url.includes('/mock/llm/')).pop();
    const body = JSON.stringify(llmReq.body);
    expect(body).toContain('[资料]');
    expect(body).toContain('CONSOLIDATED STATEMENTS OF OPERATIONS');

    // 页码引用 chip → 跳回阅读 view
    await bubble.locator('.cite').click();
    await expect(page.locator('#view-reader')).toBeVisible();
  });

  test('未配置 AI 时给出设置提示', async ({ page }) => {
    await seedSettings(page, { llmApiKey: '', llmBaseUrl: '', llmModel: '' });
    await page.goto('/index.html');
    await page.locator('#tabbar .tab[data-view=qa]').click();
    await page.locator('#qa-input').fill('营收多少');
    await page.locator('#qa-send').click();
    await expect(page.locator('.msg.assistant').last()).toContainText('还没有配置 AI 接口');
  });
});
