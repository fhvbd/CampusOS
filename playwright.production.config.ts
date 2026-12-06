import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/production',
  workers: 1,
  use: { channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL, timezoneId: 'America/Los_Angeles', trace: 'retain-on-failure' },
});
