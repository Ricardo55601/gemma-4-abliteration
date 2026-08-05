// 测试辅助：设置种子、上传夹具 PDF、通用等待
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const SAMPLE_PDF = join(FIXTURES, 'sample-10k.pdf');

// 把 LLM / EDGAR base 指向同源 mock；在页面加载前写入 localStorage。
// 每次调用生成独立 tag 命名空间，并行测试的请求记录互不干扰。返回 tag。
let seq = 0;
export async function seedSettings(page, overrides = {}) {
  const tag = `t${Date.now().toString(36)}${(seq++).toString(36)}`;
  const settings = {
    llmBaseUrl: `http://127.0.0.1:8765/mock/llm/${tag}/v1`,
    llmApiKey: 'test-key',
    llmModel: 'mock-model',
    edgarDataBase: 'http://127.0.0.1:8765/mock/edgar',
    edgarWwwBase: 'http://127.0.0.1:8765/mock/edgar-www',
    ...overrides,
  };
  await page.addInitScript((s) => {
    localStorage.setItem('finreader.settings', JSON.stringify(s));
  }, settings);
  return tag;
}

export async function mockRequests(page, tag) {
  const res = await page.request.get(`http://127.0.0.1:8765/mock/_requests?tag=${tag}`);
  return res.json();
}

// 上传夹具 PDF 并等待第一页渲染出 text layer
export async function openSamplePdf(page) {
  await page.goto('/index.html');
  await page.locator('#tabbar .tab[data-view=library]').click();
  await page.locator('#file-input').setInputFiles(SAMPLE_PDF);
  await page.locator('#pdf-pages .page canvas').first().waitFor({ timeout: 20000 });
  await page.locator('.textLayer span').first().waitFor({ timeout: 20000 });
}
