// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Olvos server entry point.
import { readFileSync } from 'node:fs';
import http from 'node:http';

import { loadConfig, signInConfigured } from './config.mjs';
import { createHandler } from './http/handler.mjs';
import { inContainer } from './lib/nearby.mjs';
import { createFX } from './markets/fx.mjs';
import { createMarkets } from './markets/markets.mjs';
import { createPriceHistory } from './markets/pricehistory.mjs';
import { createPrices, pricesAllowed } from './markets/prices.mjs';
import { createProviders } from './markets/providers.mjs';
import { createTreasuries } from './markets/treasuries.mjs';
import { createLogger } from './operations/log.mjs';
import { createMetrics } from './operations/metrics.mjs';
import { createSources } from './sources/sources.mjs';
import { createStore } from './storage/store.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Olvos needs Node.js 22.13 or newer (found ${process.versions.node}).`);
  process.exit(1);
}

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(`Olvos cannot start: ${error.message}`);
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const logger = createLogger({ level: config.logLevel, format: config.logFormat });
const metrics = createMetrics({ version });
// A crash is logged before the process goes down, so the reason isn't lost.
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, error => {
    logger.error('crashed', { source: event, error: error instanceof Error ? error : new Error(String(error)) });
    process.exit(1);
  });
}
let store;
try {
  store = createStore(config.dataDir, { log: (event, fields) => logger.warn(event, fields) });
} catch (error) {
  console.error(`Olvos cannot start: ${error.message}`);
  process.exit(1);
}
const dev = process.argv.includes('--dev');
const vite = dev
  ? await (
      await import('vite')
    ).createServer({ server: { middlewareMode: true, allowedHosts: [...config.allowedHosts] }, appType: 'spa' })
  : null;
const fx = createFX(store);
const providers = createProviders(store);
const prices = createPrices(store, { enabled: () => pricesAllowed(config, store), providers });
const priceHistory = createPriceHistory(store, { enabled: () => pricesAllowed(config, store) });
const markets = createMarkets(store, { enabled: () => pricesAllowed(config, store) });
const treasuries = createTreasuries(store, { enabled: () => pricesAllowed(config, store) });
const handler = createHandler(
  store,
  vite,
  createSources(store, { fx, prices, treasuries, priceHistory, allowLocal: config.localOnly }),
  fx,
  config,
  {
    logger,
    metrics,
    markets,
    providers,
  },
);
const server = http.createServer(handler);
// Background sync: check every 5 minutes which sources are due (first check shortly after start).
const background = () => handler.scheduler.tick().catch(error => logger.error('scheduler_failed', { error }));
const syncTimer = setInterval(background, 5 * 60_000);
const firstSync = setTimeout(background, 30_000);
syncTimer.unref();
firstSync.unref();
// Questions from Signal, while asking from Signal is set up and on: the bridge is asked every few seconds, one read at
// a time (a slow answer just delays the next read).
if (config.signal) {
  const askSignal = async () => {
    await handler.signalChat.poll().catch(() => {});
    setTimeout(askSignal, 4000).unref();
  };
  setTimeout(askSignal, 10_000).unref();
}
// The asset catalogue: free exchange lists, fetched a minute after start and then weekly (checked twice a day).
const preload = () =>
  void markets
    .preload()
    .then(
      r =>
        r.counts &&
        logger.info('asset_lists', {
          count: Object.values(r.counts).reduce((s, n) => s + n, 0),
          failed: r.failed.length,
        }),
    )
    .catch(() => {});
setTimeout(preload, 60_000).unref();
setInterval(preload, 12 * 3_600_000).unref();
// Full names for held ISINs: a little after start, then twice a day (each ISIN at most monthly).
const nameHoldings = () => {
  const isins = store.sources
    .list()
    .flatMap(c => store.sources.details(c.id)?.positions ?? [])
    .map(p => p.isin)
    .filter(Boolean);
  void markets.nameIsins(isins).catch(() => {});
};
setTimeout(nameHoldings, 120_000).unref();
setInterval(nameHoldings, 12 * 3_600_000).unref();
// Sector, country, fund charges and announced dividends for holdings without facts: after start, then twice a day
// (each holding at most monthly).
let describeAgain;
let followUps = 0; // since the last regular run: a holding the service never answers for isn't asked about all day
const describeHoldings = () =>
  void handler
    .describeHoldings()
    .then(r => {
      if (r.checked) logger.info('provider_facts', { checked: r.checked });
      // More holdings than one run takes, or a service that went quiet: the rest in a quarter of an hour.
      clearTimeout(describeAgain);
      if (r.more && followUps++ < 8) describeAgain = setTimeout(describeHoldings, 15 * 60_000).unref();
    })
    .catch(() => {});
setTimeout(describeHoldings, 180_000).unref();
setInterval(() => {
  followUps = 0;
  describeHoldings();
}, 12 * 3_600_000).unref();
// News for held and watched listings, while the news alert is on: a few minutes after start, then every six hours.
const readNews = () =>
  void handler
    .readNews()
    .then(r => r.read && logger.info('news_read', { read: r.read }))
    .catch(() => {});
setTimeout(readNews, 240_000).unref();
setInterval(readNews, 6 * 3_600_000).unref();
// Signals for held and watched listings, while the signals alert is on: a few minutes after start, then every six hours.
const readSignals = () =>
  void handler
    .readSignals()
    .then(r => r.read && logger.info('signals_read', { read: r.read }))
    .catch(() => {});
setTimeout(readSignals, 300_000).unref();
setInterval(readSignals, 6 * 3_600_000).unref();
server.on('error', async error => {
  logger.error('server_error', { error });
  process.exitCode = 1;
  store.close();
  await vite?.close();
});
const SHUTDOWN_LIMIT = 10_000;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    logger.info('shutting_down', { source: signal });
    // Finish what's in progress, but never hang: an open keep-alive connection can't hold up a restart.
    setTimeout(() => process.exit(1), SHUTDOWN_LIMIT).unref();
    server.close(() => {
      store.close();
      process.exit(0);
    });
    server.closeIdleConnections();
    // Live price streams never finish on their own: give requests in progress two seconds, then end them.
    setTimeout(() => server.closeAllConnections(), 2000).unref();
  });
}
server.listen(config.port, config.bind, () => {
  logger.info(`Olvos is running: ${config.appUrl}`, {
    version,
    node: process.versions.node,
    signIn: signInConfigured(config),
  });
  if (config.openToNetwork && inContainer()) {
    logger.warn(
      'No password is set: anyone who can reach the published port can open Olvos. Publish it on 127.0.0.1 only, or set OLVOS_URL and OLVOS_PASSWORD.',
    );
  } else if (config.openToNetwork) {
    logger.info('No password is set, so only this computer is answered. Set OLVOS_URL and OLVOS_PASSWORD for others.');
  }
});
