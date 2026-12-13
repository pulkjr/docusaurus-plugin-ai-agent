import { defineConfig, devices } from '@playwright/test';

// Requires a built example site (`npm run build`). The mock LLM is started automatically.
//
// The built site is served on a dedicated port (default 3210, override with E2E_PORT),
// never :3000, so a running `npm start` / `npm run start:live` dev server is never reused
// or disturbed. E2E_BASE_URL points the suite at an already-running site instead (the
// packed-tarball consumer test uses it), and then no site server is started here.
const port = Number(process.env.E2E_PORT ?? 3210);
const externalBaseURL = process.env.E2E_BASE_URL;
const baseURL = externalBaseURL ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node examples/site/mock-llm/server.mjs',
      url: 'http://localhost:4010/health',
      reuseExistingServer: !process.env.CI,
    },
    ...(externalBaseURL
      ? []
      : [
          {
            // Serves build/ with _env/ mapped to e2e/env/, outside the build, like IIS/Apache,
            // with the plan A7 Content-Security-Policy enforced on every page.
            command: `node scripts/serve-build.mjs --dir examples/site/build --env-dir e2e/env --csp --port ${port}`,
            url: baseURL,
            // Never attach to some other process on this port: fail loudly instead.
            reuseExistingServer: false,
          },
        ]),
  ],
});
