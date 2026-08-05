import { defineConfig, devices } from '@playwright/test';

const BASE = 'http://127.0.0.1:8765';
// 容器内以 root 运行 Chromium 需要关沙箱
const LAUNCH = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };

export default defineConfig({
  testDir: './tests',
  timeout: 45000,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: BASE,
    launchOptions: LAUNCH,
  },
  webServer: {
    command: 'node tests/serve.mjs',
    url: `${BASE}/index.html`,
    reuseExistingServer: true,
  },
  projects: [
    {
      name: 'mobile',
      use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium', launchOptions: LAUNCH },
    },
    {
      name: 'desktop',
      testMatch: /viewer\.spec\.js/,
      use: { ...devices['Desktop Chrome'], launchOptions: LAUNCH },
    },
  ],
});
