// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import './tests/lib/fixedclock.mjs';

import { defineConfig, devices } from '@playwright/test';

// Visual baselines: screenshots of key pages on the synthetic server, compared with the last accepted set.
// On demand only: `npm run test:visual` compares, `npm run test:visual:update` accepts. Baselines live in
// .visual-baselines/ (ignored by git): they're per machine, since fonts and rendering differ between systems.
export default defineConfig({
  testDir: './tests/visual',
  workers: 1,
  snapshotPathTemplate: '.visual-baselines/{projectName}/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' } },
  use: { baseURL: 'http://127.0.0.1:5174' },
  projects: [
    {
      name: 'desktop',
      use: { channel: process.env.CI ? undefined : 'chrome', viewport: { width: 1280, height: 900 } },
    },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'node --import ./tests/lib/fixedclock.mjs tests/browser/source-browser-server.mjs',
    url: 'http://127.0.0.1:5174/api/workspace',
    reuseExistingServer: false,
  },
});
