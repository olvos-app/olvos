// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Measures a large synthetic workspace on a real local server: response times, memory and backup size.
// It never touches the network or real data. Run: npm run test:scale [transactions]
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createReadTools } from '../server/assistant/readtools.mjs';
import { createHandler } from '../server/http/handler.mjs';
import { createFX } from '../server/markets/fx.mjs';
import { createSources } from '../server/sources/sources.mjs';
import { createBackups } from '../server/storage/backup.mjs';
import { createStore } from '../server/storage/store.mjs';
import { DAY } from '../shared/core/period.mjs';

const COUNT = Number(process.argv[2] || 50_000);
const ACCOUNTS = 10;
const HOLDINGS = 1000;
const PER_DAY = 5;
// Worst-case limits on a typical small server. A miss means the app will feel slow, so the run fails.
const BUDGET_MS = { read: 500, heavy: 2000, backup: 15_000, cached: 100 };

const offline = () => Promise.reject(Error('The scale test stays offline.'));
const accounts = Array.from({ length: ACCOUNTS }, (_, index) => ({
  id: `account-${index}`,
  name: `Account ${index}`,
  institution: 'Sample Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount: '1000.00',
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
}));
const CATEGORIES = ['Groceries', 'Transport', 'Dining', 'Shopping', 'Utilities', 'Health'];
const today = Date.parse('2026-10-01T00:00:00Z');
function transaction(index) {
  const date = new Date(today - Math.floor(index / PER_DAY) * DAY).toISOString().slice(0, 10);
  return {
    id: `scale-${index}`,
    date,
    description: `Sample merchant ${index % 400}`,
    amount: (1 + (index % 9000) / 100).toFixed(2),
    kind: 'Expense',
    category: CATEGORIES[index % CATEGORIES.length],
    accountId: `account-${index % ACCOUNTS}`,
  };
}

const directory = mkdtempSync(join(tmpdir(), 'olvos-scale-'));
const store = createStore(directory);
const failures = [];
const rows = [];
let server;
function record(name, ms, budget) {
  rows.push([name, `${Math.round(ms)} ms`, `${budget} ms`, ms > budget ? 'OVER' : 'ok']);
  console.log(`  ${name}: ${Math.round(ms)} ms`);
  if (ms > budget) failures.push(name);
}
async function timed(run) {
  const start = performance.now();
  const result = await run();
  return [performance.now() - start, result];
}

try {
  store.save({ version: 1, demo: false, accounts, transactions: [] });
  const [seeded] = await timed(() =>
    store.transaction(() => store.transactions.insert(Array.from({ length: COUNT }, (_, i) => transaction(i)))),
  );
  const years = (COUNT / PER_DAY / 365).toFixed(1);
  console.log(
    `${COUNT} transactions, ${years} years, ${ACCOUNTS} accounts, ${HOLDINGS} holdings. Seeded in ${Math.round(seeded)} ms.`,
  );

  const fx = createFX(store, { fetchImpl: offline });
  const sources = createSources(store, { fetchImpl: offline, fx });
  server = http.createServer(createHandler(store, null, sources, fx));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (path, body) => {
    const response = await fetch(`${base}/${path}`, {
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
    return response.text();
  };
  // A broker with many holdings, on top of the transactions.
  const broker = await sources.connect({ providerId: 'revolut', label: 'Large portfolio', currency: 'EUR' });
  const brokerAccount = store.accounts().accounts.find(a => a.source?.connectionId === broker.id);
  store.sources.putDetails(broker.id, {
    version: 1,
    fetchedAt: '2026-10-01T00:00:00.000Z',
    positions: Array.from({ length: HOLDINGS }, (_, i) => ({
      externalId: `H${i}`,
      symbol: `H${i}`,
      name: `Sample holding ${i}`,
      invested: `${100 + i}.00`,
      pnl: `${(i % 40) - 20}.00`,
      quantity: '1',
      currency: 'EUR',
      assetClass: 'Stock',
    })),
    copies: [],
    trades: [],
    activities: [],
    balances: [],
    coverage: { from: '2026-01-01', to: '2026-10-01' },
    warnings: [],
  });
  const year = { from: '2025-10-01', to: '2026-10-01', currency: 'EUR' };
  const checks = [
    ['Workspace', 'read', 'workspace'],
    ['Transaction page', 'read', 'transactions', { page: 0, size: 50 }],
    ['Transaction search', 'read', 'transactions', { query: 'merchant 42', page: 0, size: 50 }],
    ['Insights, one year', 'heavy', 'insights', year],
    ['Spending, one year', 'heavy', 'spending', year],
    // Straight after the first read: a later export writes to the activity log, which clears it.
    ['Spending, read again', 'cached', 'spending', year],
    ['Recurring', 'heavy', 'recurring', { currency: 'EUR' }],
    ['Cash forecast', 'heavy', 'forecast', { currency: 'EUR', days: 90 }],
    ['Full export', 'heavy', 'export/all', {}],
    [
      'Positions by value',
      'read',
      'history',
      { accountId: brokerAccount.id, kind: 'positions', sort: 'amount-desc', pageSize: 50 },
    ],
  ];
  for (const [name, kind, path, body] of checks) {
    const [ms] = await timed(() => call(path, body));
    record(name, ms, BUDGET_MS[kind]);
  }

  const password = randomBytes(16).toString('hex');
  const backups = createBackups(store);
  // Each thing the assistant, the REST API and MCP can read.
  const tools = createReadTools(store);
  for (const { name } of tools.list) {
    const [ms] = await timed(() => tools.call(name, {}));
    record(`Reads: ${name}`, ms, BUDGET_MS.heavy);
  }
  const [exported, backup] = await timed(() => backups.export({ password }));
  record('Encrypted backup', exported, BUDGET_MS.backup);
  const [inspected, review] = await timed(() => backups.inspect({ backup, password }));
  record('Backup check', inspected, BUDGET_MS.backup);
  const fresh = createStore(join(directory, 'restore'));
  const restoring = createBackups(fresh);
  const check = await restoring.inspect({ backup, password });
  const [restored] = await timed(() => restoring.restore({ backup, password, ...check }));
  record('Restore', restored, BUDGET_MS.backup);
  fresh.close();
  console.table(rows.map(([step, time, budget, result]) => ({ step, time, budget, result })));
  const mb = bytes => `${(bytes / 1_048_576).toFixed(1)} MB`;
  console.log(
    `Database ${mb(statSync(join(directory, 'olvos.sqlite')).size)}, backup ${mb(JSON.stringify(backup).length)}, ` +
      `peak memory ${mb(process.resourceUsage().maxRSS * 1024)}. Backup holds ${review.summary.transactions} transactions.`,
  );
} catch (error) {
  failures.push(error.message);
} finally {
  server?.closeAllConnections();
  server?.close();
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
if (failures.length) {
  console.error(`Scale test failed: ${failures.join('; ')}`);
  process.exitCode = 1;
}
