// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import './tests/lib/fixedclock.mjs';

import { defineConfig, devices } from '@playwright/test';

// Browser tests run against an isolated server with a temporary database and synthetic providers
// (tests/browser/source-browser-server.mjs). They never touch a real workspace. Run `npm run build` first.
// Each browser is a separate run, since specs share one server and the last one erases it.
const profile = { firefox: 'Desktop Firefox', webkit: 'Desktop Safari', phone: 'Pixel 7' }[
  process.env.TEST_BROWSER ?? ''
];

const ci = Boolean(process.env.CI);
// WebKit draws three to four times slower on Linux than on a Mac.
const slow = process.env.TEST_BROWSER === 'webkit' && process.platform === 'linux';

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  timeout: slow ? 90_000 : 30_000,
  // Shared CI machines are slower and noisier than a laptop. A test that fails and then passes on a retry is reported
  // as flaky (a warning on the pull request, with a trace in the artifact) instead of failing the run.
  retries: ci ? 2 : 0,
  expect: { timeout: ci ? 10_000 : 5_000 },
  reporter: ci ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    baseURL: 'http://127.0.0.1:5174',
    // Nothing answers at this proxy, so a request to any address but the test servers fails before it leaves the machine.
    // `<-loopback>` puts Chromium's other local names behind it too.
    proxy: { server: 'http://127.0.0.1:9', bypass: '<-loopback>,127.0.0.1' },
    actionTimeout: 10_000,
    navigationTimeout: slow ? 30_000 : 10_000,
    reducedMotion: 'reduce',
    // The app's service worker would answer requests before a test's own routes; the offline test turns it on.
    serviceWorkers: 'block',
    // Locally, use the installed Chrome; in CI, Playwright's bundled Chromium.
    ...(profile ? devices[profile] : { channel: ci ? undefined : 'chrome' }),
  },
  webServer: {
    command: 'node --import ./tests/lib/fixedclock.mjs tests/browser/source-browser-server.mjs',
    url: 'http://127.0.0.1:5174/api/workspace',
    reuseExistingServer: false,
  },
});
