import { defineConfig, devices } from '@playwright/test';

// Requires a built example site (`npm run build`). The mock LLM is started automatically.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node examples/site/mock-llm/server.mjs',
      url: 'http://localhost:4010/health',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run serve -w example-site',
      url: 'http://localhost:3000',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
