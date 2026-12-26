import { defineConfig } from '@playwright/test';

/**
 * End-to-end check of the counter prototype in a real browser.
 * PW_CHROMIUM_PATH lets a machine reuse an already-downloaded Chromium instead of
 * running `npx playwright install chromium`.
 */
const PORT = Number(process.env.PW_PORT ?? 4173);

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  fullyParallel: true, // every test has its own browser storage and its own screenshot files
  workers: 3,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1366, height: 860 },
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: {
    command: `npx vite build --outDir test-results/site --emptyOutDir && npx vite preview --outDir test-results/site --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
