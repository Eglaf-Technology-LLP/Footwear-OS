import { defineConfig } from '@playwright/test';

/**
 * End-to-end check of the counter prototype in a real browser.
 * PW_CHROMIUM_PATH lets a machine reuse an already-downloaded Chromium instead of
 * running `npx playwright install chromium`.
 */
const PORT = Number(process.env.PW_PORT ?? 4173);
/** The stand-in for Supabase that e2e/live.spec.ts talks to. */
const DATABASE = PORT + 26;

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  fullyParallel: true, // every test has its own browser storage and its own screenshot files
  workers: 3,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    // One build serves both: these tests choose the demo, live.spec.ts starts without this choice.
    storageState: { cookies: [], origins: [{ origin: `http://localhost:${PORT}`, localStorage: [{ name: 'fos-mode', value: 'demo' }] }] },
    viewport: { width: 1366, height: 860 },
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: [
    {
      command: `node tests/live/server.ts ${DATABASE}`,
      url: `http://localhost:${DATABASE}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite build --outDir test-results/site --emptyOutDir && npx vite preview --outDir test-results/site --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      // Never the real project, whatever .env says.
      env: { VITE_SUPABASE_URL: `http://localhost:${DATABASE}`, VITE_SUPABASE_ANON_KEY: 'test-key' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
