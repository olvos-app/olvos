// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Conformance checks every connector passes from its fixture (credentials and a fake `fetch`): valid output, no
// echoed secrets, user-safe errors. Run by tests/connectors/connectors.test.mjs.
import assert from 'node:assert/strict';

import { validateRecord } from '../storage/history.mjs';
import { isCredentials } from '../storage/vault.mjs';
import { validateSnapshot } from './schema.mjs';
import { ConnectorError } from './sdk.mjs';

const NOW = () => new Date();

/** Secret-looking values from the fixture must never appear in anything the connector returns. */
function assertNoSecrets(value, credentials, label, fields) {
  const text = JSON.stringify(value);
  // A plain text field (a bank's name) is no secret.
  const open = new Set(fields.filter(f => f.type === 'text').map(f => f.name));
  for (const [name, secret] of Object.entries(credentials)) {
    if (!open.has(name) && typeof secret === 'string' && secret.length >= 12) {
      assert.ok(!text.includes(secret), `${label} leaks credential field “${name}”`);
    }
  }
}

/** Every request, or the ones `match` picks, gets this answer instead. A new function each time: a sync keeps its own. */
const answering =
  (fixture, body, { status = 200, match = () => true } = {}) =>
  (url, options) =>
    match(new URL(url), options)
      ? Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
      : fixture.fetch(url, options);

/** A refusal in Olvos's own words: a ConnectorError that repeats neither a secret nor what the provider wrote. */
const safeError = (credentials, body) => error =>
  error instanceof ConnectorError &&
  ![...Object.values(credentials), ...Object.values(body ?? {})].some(
    text => typeof text === 'string' && text.length >= 12 && error.message.includes(text),
  );

/** Ledger rows as history keeps them. A coin pegged to the dollar never costs what the coin on its other side does. */
function checkActivities(activities) {
  for (const row of activities) {
    validateRecord('activity', row);
    assert.ok(!/e-/i.test(String(row.quantity ?? '')), `quantity ${row.quantity} must be a plain decimal`);
    if (row.price != null && ['USDT', 'USDC'].includes(row.symbol)) {
      assert.ok(Math.abs(Number(row.price) - 1) < 0.2, `${row.symbol} can't have the pair's price (${row.price})`);
    }
  }
}

/** What a broken answer may do: stop the sync, or be named in a warning. It never changes an amount in silence. */
async function checkFailures(connector, fixture, credentials, ctx) {
  const amounts = snapshot => JSON.stringify(snapshot.accounts.map(a => [a.externalId, a.kind, a.amount]).sort());
  const asked = new Set();
  const route = (url, options) => `${(options?.method ?? 'GET').toUpperCase()} ${url.host}${url.pathname}`;
  const whole = await connector.read(
    ctx({
      fetch: (url, options) => {
        asked.add(route(new URL(url), options));
        return fixture.fetch(url, options);
      },
    }),
  );
  const bodies = [{}, [], ...(fixture.errors ?? [])];
  for (const body of bodies) {
    await assert.rejects(
      connector.read(ctx({ fetch: answering(fixture, body) })),
      safeError(credentials, body),
      `an answer of ${JSON.stringify(body)} with HTTP 200 must become a ConnectorError, never an empty account`,
    );
  }
  const partial = [
    ...[...asked].map(path => [{ error: 'down' }, 500, (url, options) => route(url, options) === path, path]),
    ...[...asked].flatMap(path =>
      (fixture.errors ?? []).map(body => [body, 200, (url, options) => route(url, options) === path, path]),
    ),
  ];
  for (const [body, status, match, path] of partial) {
    let read;
    try {
      read = await connector.read(ctx({ fetch: answering(fixture, body, { status, match }) }));
    } catch (error) {
      assert.ok(safeError(credentials, body)(error), `${path} failing must become a safe ConnectorError: ${error}`);
      continue;
    }
    assert.ok(
      amounts(read) === amounts(whole) || read.warnings.some(w => !whole.warnings.includes(w)),
      `${path} failing (HTTP ${status}) changes an amount without a warning`,
    );
  }
  if (fixture.prices) {
    for (const [body, status] of [
      [{}, 500],
      [{}, 200],
      [[], 200],
    ]) {
      const match = url => fixture.prices.test(url.pathname);
      await assert.rejects(
        connector.read(ctx({ fetch: answering(fixture, body, { status, match }) })),
        ConnectorError,
        'without prices the last known value must stay: a sync never saves 0.00 for what is held',
      );
    }
  }
}

export async function checkConnector(connector, fixture) {
  const { manifest } = connector;
  assert.ok(manifest.id && manifest.name && manifest.description, 'manifest needs id, name and description');

  // Credentials
  let credentials = {};
  if (manifest.auth.type !== 'none') {
    if (manifest.auth.fields.some(f => !f.optional)) {
      assert.throws(() => connector.validate({}), ConnectorError, 'validate({}) must throw a ConnectorError');
    }
    credentials = connector.validate(fixture.fields);
    const ctx = ({ fetch = fixture.fetch, ...extra } = {}) => ({
      credentials,
      fetch,
      fetchImpl: fetch,
      now: NOW,
      rateLimitMs: 0,
      ...extra,
    });

    // Bank sign-in
    if (manifest.auth.type === 'redirect') {
      const started = await connector.authorize(
        ctx({ state: 'state-123', redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' }),
      );
      assert.match(started.url, /^https:\/\//, 'authorize() must return an https URL');
      const done = await connector.complete(ctx({ pending: started.pending }), fixture.callbackQuery);
      assert.ok(done.credentials && typeof done.credentials === 'object', 'complete() must return credentials');
      credentials = done.credentials;
      assert.ok(isCredentials(credentials), 'what complete() returns must fit in a backup');
      await assert.rejects(
        connector.complete(ctx({ pending: started.pending }), { error: 'access_denied' }),
        ConnectorError,
        'a declined sign-in must throw a ConnectorError',
      );
    }

    // Reading
    const snapshot = await connector.read(ctx({ previous: {} }));
    assert.equal(validateSnapshot(snapshot), snapshot, 'every account in the fixture must be in a supported currency');
    assertNoSecrets(snapshot, credentials, 'read()', manifest.auth.fields);
    assert.ok(
      !snapshot.transactions?.length || manifest.provides.includes('transactions'),
      "read() returns transactions, so provides must list 'transactions'",
    );
    if (manifest.provides.includes('transactions')) {
      assert.ok(
        Array.isArray(snapshot.transactions),
        'sources that provide transactions must return snapshot.transactions',
      );
    }

    // Failures are user-safe
    for (const status of [401, 429, 500]) {
      const failing = async () => new Response(JSON.stringify({ secret: Object.values(credentials)[0] }), { status });
      await assert.rejects(
        connector.read(ctx({ fetch: failing })),
        safeError(credentials),
        `HTTP ${status} must become a safe ConnectorError`,
      );
    }
    await checkFailures(connector, fixture, credentials, ctx);
    const offline = async () => {
      throw new Error('offline');
    };
    await assert.rejects(
      connector.read(ctx({ fetch: offline })),
      error => error instanceof ConnectorError && error.code === 'network',
      'network failures must be ConnectorError("network")',
    );

    // A card paid more than it owes is no debt. A provider that doesn't document the sign says so instead.
    if (['bank', 'card', 'aggregator'].includes(manifest.category) && manifest.provides.includes('transactions')) {
      assert.ok(
        fixture.cardInCredit || fixture.creditSignUnknown,
        'the fixture needs cardInCredit (a fetch) or creditSignUnknown (why the sign can’t be known)',
      );
    }
    if (fixture.cardInCredit) {
      const read = await connector.read(
        ctx({
          fetch: fixture.cardInCredit,
          previous: { kinds: Object.fromEntries(snapshot.accounts.map(a => [a.externalId, a.kind])) },
        }),
      );
      const card = read.accounts.find(a => a.kind === 'Debt');
      assert.equal(Number(card.amount), 0, 'a card in credit owes nothing');
      assert.ok(
        read.warnings.some(w => w.includes('in credit')),
        'and a warning says it is in credit',
      );
    }

    // Investment details
    if (connector.details) {
      const details = await connector.details(ctx());
      assert.ok(
        Array.isArray(details.positions) && Array.isArray(details.trades) && Array.isArray(details.balances),
        'details() needs positions, trades and balances arrays',
      );
      for (const trade of details.trades) validateRecord('trade', trade);
      for (const balance of details.balances) validateRecord('balance', balance);
      checkActivities([...(details.activities ?? []), ...(details.accounts ?? []).flatMap(a => a.activities ?? [])]);
      assertNoSecrets(details, credentials, 'details()', manifest.auth.fields);
      // What a source says it provides is what the catalog shows: it must list everything it returns.
      const returned = {
        positions: details.positions,
        trades: details.trades,
        activity: details.activities ?? [],
        history: details.balances,
      };
      for (const [capability, rows] of Object.entries(returned)) {
        assert.ok(
          !rows.length || manifest.provides.includes(capability),
          `details() returns ${capability} rows, so provides must list '${capability}'`,
        );
      }
    }
  }

  // File importers
  for (const importer of connector.importers) {
    const sample = fixture.files?.[importer.id];
    assert.ok(sample, `fixture.files["${importer.id}"] is required to test the importer`);
    const parsed = importer.parse(sample, { dateFormat: 'dmy', numberFormat: 'dot' });
    assert.ok(
      Array.isArray(parsed.entries) && parsed.entries.length > 0,
      `importer ${importer.id} must parse the sample file`,
    );
    for (const entry of parsed.entries) validateRecord(entry.kind, entry.record);
  }
  return true;
}
