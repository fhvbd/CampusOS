import { defineConfig } from '@playwright/test';

const port = process.env.PLAYWRIGHT_PORT ?? '3000';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  // Express 的演示待办存于进程内，串行运行避免用例争用。
  workers: 1,
  use: {
    baseURL,
    browserName: 'chromium',
    channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev',
    env: { PORT: port },
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
  },
});
