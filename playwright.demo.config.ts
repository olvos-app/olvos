// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tries the website's live demo as it will be published. Run `npm run build:demo` first.
import { defineConfig, devices } from '@playwright/test';

const ci = Boolean(process.env.CI);
const PORT = 5175;

export default defineConfig({
  testDir: './tests/demo',
  retries: ci ? 2 : 0,
  reporter: ci ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}/demo/` },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'phone', use: devices['Pixel 7'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
  ],
  webServer: {
    command: `vite preview -c demo/vite.config.ts --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/demo/`,
    reuseExistingServer: false,
  },
});
