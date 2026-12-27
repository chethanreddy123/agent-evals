import { defineConfig } from '@playwright/test';

const port = Number(process.env.BROWSER_TEST_PORT || 4362);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './test',
  testMatch: '**/*.spec.ts',
  workers: 1,
  // Lets --shard split by test. Each shard starts its own server and data folder.
  fullyParallel: true,
  reporter: 'list',
  timeout: 20000,
  use: {
    baseURL,
    viewport: { width: 1360, height: 850 },
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node dist/scripts/browser-test.mjs',
    env: { BROWSER_TEST_PORT: String(port) },
    url: baseURL + '/api/workspace',
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 3000 },
  },
});
