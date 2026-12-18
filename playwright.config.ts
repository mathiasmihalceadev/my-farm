import { defineConfig, devices } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

/**
 * Uses Playwright's own Chromium when it is installed (CI runs `npx playwright install`).
 * Where downloads are blocked, falls back to PW_CHROMIUM_PATH or any Chromium already
 * present in PLAYWRIGHT_BROWSERS_PATH / ~/.cache/ms-playwright.
 */
function chromiumExecutable(): string | undefined {
  if (process.env.PW_CHROMIUM_PATH) return process.env.PW_CHROMIUM_PATH;
  try {
    if (existsSync(chromium.executablePath())) return undefined;
  } catch {
    // fall through to the search below
  }
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, join(process.env.HOME ?? '', '.cache/ms-playwright')].filter((r): r is string => !!r);
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const dirs = readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort()
      .reverse();
    for (const d of dirs) {
      const exe = join(root, d, 'chrome-linux64', 'chrome');
      if (existsSync(exe)) return exe;
    }
  }
  return undefined;
}

const executablePath = chromiumExecutable();
const PORT = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list']] : [['line']],
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 1024, height: 576 },
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 576 }, launchOptions: executablePath ? { executablePath } : {} },
    },
  ],
  // Tests the production build, served statically, exactly as it will be published.
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'ignore',
  },
});
