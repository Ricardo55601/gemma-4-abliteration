import { test, expect } from '@playwright/test';
import { seedSettings, openSamplePdf, mockRequests } from './helpers.mjs';

// 定位目标词的可点击坐标：沿 span 横向扫描，用 caretRangeFromPoint 反查
// 直到命中目标词的字符区间（span 有 scaleX 变换，Range 矩形不可靠）。
// 连续两次测量一致才点击，避免平滑滚动进行中坐标漂移。
async function tapWord(page, word) {
  const measure = () => page.evaluate((w) => {
    for (const span of document.querySelectorAll('.textLayer span')) {
      const idx = span.textContent.indexOf(w);
      if (idx < 0) continue;
      const node = span.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) continue;
      span.scrollIntoView({ block: 'center', behavior: 'instant' });
      const rect = span.getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      for (let x = rect.left + 1; x < rect.right; x += 2) {
        const caret = document.caretRangeFromPoint(x, y);
        if (caret && caret.startContainer === node
            && caret.startOffset > idx && caret.startOffset < idx + w.length) {
          return { x, y };
        }
      }
    }
    return null;
  }, word);

  let pt = null;
  for (let i = 0; i < 10; i++) {
    const a = await measure();
    await page.waitForTimeout(150);
    const b = await measure();
    if (a && b && Math.abs(a.y - b.y) < 1 && Math.abs(a.x - b.x) < 1) { pt = b; break; }
  }
  if (!pt) throw new Error(`word not clickable in text layer: ${word}`);
  await page.mouse.click(pt.x, pt.y);
}

test.describe('点词查询', () => {
  test('词典命中：Deferred Revenue 秒出双语释义且不调 LLM', async ({ page }) => {
    const tag = await seedSettings(page);
    await openSamplePdf(page);

    // 翻到 MD&A 页
    await page.locator('#page-jump').fill('2');
    await page.locator('#page-jump').dispatchEvent('change');
    await page.locator('.page[data-page="2"] .textLayer span').first().waitFor({ timeout: 15000 });

    await tapWord(page, 'Deferred');
    await expect(page.locator('#sheet')).toBeVisible();
    await expect(page.locator('#sheet-content h3')).toHaveText('Deferred Revenue');
    await expect(page.locator('#sheet-content .sheet-zh')).toContainText('递延收入');

    // 词典命中不触发 LLM
    const reqs = await mockRequests(page, tag);
    expect(reqs.filter((r) => r.url.includes('/mock/llm/'))).toHaveLength(0);
  });

  test('词典未命中：生造词走 LLM 流式解释且请求带上下文', async ({ page }) => {
    const tag = await seedSettings(page);
    await openSamplePdf(page);

    await page.locator('#page-jump').fill('2');
    await page.locator('#page-jump').dispatchEvent('change');
    await page.locator('.page[data-page="2"] .textLayer span').first().waitFor({ timeout: 15000 });

    await tapWord(page, 'Zorbified');
    await expect(page.locator('#sheet')).toBeVisible();
    await expect(page.locator('#sheet-content [data-role=stream]')).toContainText('模拟的术语解释', { timeout: 15000 });

    const reqs = await mockRequests(page, tag);
    const llmReqs = reqs.filter((r) => r.url.includes('/mock/llm/'));
    expect(llmReqs.length).toBeGreaterThan(0);
    const body = JSON.stringify(llmReqs[0].body);
    expect(body).toContain('Zorbified');
    expect(body).toContain('上下文');
  });

  test('未配置 AI 时词典外词条提示去设置', async ({ page }) => {
    await seedSettings(page, { llmApiKey: '', llmBaseUrl: '', llmModel: '' });
    await openSamplePdf(page);

    await page.locator('#page-jump').fill('2');
    await page.locator('#page-jump').dispatchEvent('change');
    await page.locator('.page[data-page="2"] .textLayer span').first().waitFor({ timeout: 15000 });

    await tapWord(page, 'Zorbified');
    await expect(page.locator('#sheet-content')).toContainText('未配置 AI 接口');
    await page.locator('[data-action=goto-settings]').click();
    await expect(page.locator('#view-settings')).toBeVisible();
  });
});
