import { test, expect } from '@playwright/test';

test.describe('设置', () => {
  test('保存后刷新仍在，Key 为掩码输入框', async ({ page }) => {
    await page.goto('/index.html');
    await page.locator('#tabbar .tab[data-view=settings]').click();

    await page.locator('#set-llm-base').fill('https://api.openai.com/v1');
    await page.locator('#set-llm-key').fill('sk-test-123');
    await page.locator('#set-llm-model').fill('gpt-5.2');
    await page.locator('#settings-save').click();
    await expect(page.locator('#toast')).toContainText('已保存');

    await page.reload();
    await page.locator('#tabbar .tab[data-view=settings]').click();
    await expect(page.locator('#set-llm-base')).toHaveValue('https://api.openai.com/v1');
    await expect(page.locator('#set-llm-key')).toHaveValue('sk-test-123');
    await expect(page.locator('#set-llm-model')).toHaveValue('gpt-5.2');
    // 掩码：password 输入框
    await expect(page.locator('#set-llm-key')).toHaveAttribute('type', 'password');
  });

  test('非法 Base URL 有校验提示', async ({ page }) => {
    await page.goto('/index.html');
    await page.locator('#tabbar .tab[data-view=settings]').click();
    await page.locator('#set-llm-base').fill('api.openai.com/v1');
    await page.locator('#settings-save').click();
    await expect(page.locator('#settings-error')).toBeVisible();
    await expect(page.locator('#settings-error')).toContainText('http(s)://');
  });
});
