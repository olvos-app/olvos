// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Banks through Enable Banking: sign-in, mapping rows, long histories, renewed approvals and pending rows.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../server/access/viewer.mjs';
import {
  bankLogo,
  default as connector,
  markRow,
  pickBalance,
  toTransaction,
} from '../../server/connectors/enablebanking/index.mjs';
import { unreadDays } from '../../server/connectors/lib/bank.mjs';
import { renamedRows } from '../../server/sources/sourceapply.mjs';
import { createSources } from '../../server/sources/sources.mjs';
import { withStore } from '../lib/store.mjs';
import * as bank from './enablebanking.fixture.mjs';

const empty = { version: 1, demo: false, accounts: [], transactions: [] };
const fx = { toEUR: async () => ({ fx: '1', fxDate: '2026-10-28', fxProvider: 'test' }) };

test('bank logos use the institution and country, with encoded path segments', () => {
  assert.equal(
    bankLogo({ country: 'gb', bank: 'Sample Bank & Co' }),
    'https://enablebanking.com/brands/GB/Sample%20Bank%20%26%20Co/',
  );
});

async function setup(fn) {
  await withStore(async store => {
    await fn(store);
  });
}

test('bank sign-in, review, multi-account save, transactions and one-click sync', () =>
  setup(async store => {
    store.save(empty);
    let clock = new Date('2026-10-28T12:00:00Z');
    const sources = createSources(store, { fetchImpl: bank.fetch, now: () => clock, fx });

    const connection = sources.connect({
      providerId: 'enablebanking',
      label: 'Example Bank',
      credentials: bank.fields,
    });
    assert.equal(connection.next, 'authorize');
    assert.equal(connection.status, 'authorizing');
    await assert.rejects(sources.preview({ connectionId: connection.id }), /approving access/);
    await assert.rejects(
      sources.authorize({ connectionId: connection.id, redirectUrl: 'http://evil.example/cb' }),
      /redirect URL/,
    );

    const { url } = await sources.authorize({
      connectionId: connection.id,
      redirectUrl: 'http://127.0.0.1:5173/api/sources/callback',
    });
    assert.match(url, /^https:\/\/auth\.enablebanking\.com\//);
    const auth = bank.calls.find(c => c.path === '/auth').body;
    assert.equal(auth.aspsp.name, 'Velmark Bank');
    assert.equal(auth.aspsp.country, 'FI');
    assert.equal(auth.psu_type, 'personal');

    assert.deepEqual(
      await sources.callback({ state: 'wrong', code: 'x' }).catch(e => e.message),
      'This bank sign-in link has expired. Start connecting again.',
    );
    // Without a state nothing is taken for this bank, though it is the only sign-in under way: it always sends one.
    await assert.rejects(sources.callback({ code: 'someone-elses-code' }), /link has expired/);
    await assert.rejects(sources.callback({ error: 'access_denied' }), /link has expired/);
    assert.ok(store.sources.get(connection.id).pendingAuth, 'the sign-in is still waiting');
    const state = store.sources.get(connection.id).pendingAuth.state;
    const done = await sources.callback({ state, code: 'synthetic-code' });
    assert.equal(done.connectionId, connection.id);
    const listed = sources.list().connections[0];
    assert.equal(listed.status, 'configured');
    assert.equal(listed.consentExpiresAt, '2027-04-26T12:00:00Z');
    assert.ok(
      !JSON.stringify(sources.list()).includes(bank.fields.privateKey.slice(40, 120)),
      'private key material never leaves the vault',
    );

    const first = await sources.sync({ connectionId: connection.id });
    assert.equal(first.status, 'review');
    const accounts = first.preview.snapshot.accounts;
    assert.deepEqual(
      accounts.map(a => [a.kind, a.amount]),
      [
        ['Cash', '1200.00'], // the booked balance, not the available one with a hold
        ['Debt', '240.00'],
      ],
    );
    assert.equal(
      first.preview.snapshot.transactions.length,
      8,
      'booked transactions from both pages and both accounts, the pending one marked; identical fees both kept',
    );
    assert.equal(first.preview.snapshot.transactions.filter(t => t.pending).length, 1);
    assert.equal(
      first.preview.snapshot.transactionCoverage.find(c => c.accountExternalId === 'acc-checking').status,
      'complete',
    );
    assert.equal(
      first.preview.snapshot.transactionCoverage.find(c => c.accountExternalId === 'acc-checking').pendingCount,
      1,
    );
    assert.equal(accounts[0].balanceEvidence[0].amount, '1200.00');
    assert.equal(accounts[0].balanceEvidence[0].date, '2026-10-27');
    assert.ok(first.preview.snapshot.transactions.find(t => t.pending).externalId.startsWith('pending:'));
    assert.deepEqual(
      first.preview.snapshot.transactions.filter(t => t.description === 'COM IRIS').map(t => t.externalId.slice(-2)),
      ['#1', '#2'],
    );
    const applied = await sources.apply({
      connectionId: connection.id,
      previewId: first.preview.id,
      fxMode: 'auto',
      mappings: accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
    });
    assert.equal(applied.added, 7, 'pending transactions are saved but not counted as new');
    assert.equal(store.accounts().accounts.length, 2);
    // The bank says which owed account is a card; the current account has no such word and gets none.
    assert.deepEqual(
      store.accounts().accounts.map(a => [a.kind, a.type ?? null]),
      [
        ['Cash', null],
        ['Debt', 'credit_card'],
      ],
    );
    // What each balance counts is kept with the account, so net worth history can tell a change of basis.
    assert.deepEqual(
      store.accounts().accounts.map(a => a.balanceBasis),
      ['booked', 'booked'],
    );
    const rows = store.transactions.all();
    const byDescription = Object.fromEntries(rows.map(r => [r.description, r]));
    assert.equal(byDescription['SALARY OCTOBER'].kind, 'Income');
    assert.equal(byDescription['Corner Supermarket'].kind, 'Expense');
    assert.equal(byDescription['Corner Supermarket'].amount, '40.00');
    assert.equal(byDescription['Corner Supermarket'].sourceEvidence.amount, '-40.00');
    assert.equal(byDescription['Corner Supermarket'].sourceEvidence.dateBasis, 'booking');
    assert.equal(byDescription['CARD PAYMENT'].kind, 'Transfer', 'paying off a card is not income');
    assert.equal(byDescription['NORVIK STREAM'].kind, 'Expense');

    clock = new Date('2026-10-28T12:10:00Z');
    const second = await sources.sync({ connectionId: connection.id });
    assert.equal(second.status, 'synced');
    assert.equal(second.added, 0);
    assert.equal(store.transactions.count(), 8);
    assert.equal(store.transactions.all().filter(t => t.pending).length, 1);
    const lastQuery = bank.calls.filter(c => c.path === '/accounts/acc-checking/transactions').at(-1).query;
    assert.equal(lastQuery.date_from, '2026-10-21', 'incremental sync re-reads a 7-day overlap only');

    // Consent expiry is surfaced and blocks reads until the user reconnects.
    clock = new Date('2027-05-01T00:00:00Z');
    assert.equal(sources.list().connections[0].status, 'expired');
    await assert.rejects(sources.sync({ connectionId: connection.id }), /expired/);
  }));

test('a declined bank sign-in leaves a clear error and no credentials session', () =>
  setup(async store => {
    const sources = createSources(store, { fetchImpl: bank.fetch, now: () => new Date('2026-10-28T12:00:00Z'), fx });
    const connection = sources.connect({
      providerId: 'enablebanking',
      label: 'Example Bank',
      credentials: bank.fields,
    });
    await sources.authorize({ connectionId: connection.id, redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' });
    const state = store.sources.get(connection.id).pendingAuth.state;
    const result = await sources.callback({ state, error: 'access_denied' });
    assert.match(result.error, /did not grant access/);
    assert.equal(sources.list().connections[0].status, 'error');
    assert.equal(store.sources.credentials(connection.id).sessionId, undefined);
  }));

test('Enable Banking mapping: balance preference, signs, counterparties and stable IDs', () => {
  assert.equal(
    pickBalance([{ balance_type: 'CLBD' }, { balance_type: 'ITAV' }, { balance_type: 'XXXX' }]).balance_type,
    'CLBD',
  );
  const account = { externalId: 'a', currency: 'EUR' };
  const debit = toTransaction(
    {
      transaction_amount: { amount: '10.5', currency: 'EUR' },
      credit_debit_indicator: 'DBIT',
      booking_date: '2026-10-01',
      creditor: { name: 'Shop' },
    },
    account,
  );
  assert.equal(debit.amount, '-10.50');
  assert.equal(debit.description, 'Shop');
  assert.equal(debit.counterparty, 'Shop');
  assert.match(debit.externalId, /^content:[0-9a-f]{40}$/, 'falls back to a content hash when the bank gives no ID');
  assert.equal(debit.bankCode, undefined, 'no bank code when the bank sends none');
  const withdrawal = toTransaction(
    {
      transaction_amount: { amount: '50', currency: 'EUR' },
      credit_debit_indicator: 'DBIT',
      booking_date: '2026-10-02',
      bank_transaction_code: { code: 'pmnt', sub_code: 'CCRD-CWDL' },
    },
    account,
  );
  assert.equal(withdrawal.description, 'Bank transaction', 'the name stays what the bank sends');
  assert.equal(withdrawal.bankCode, 'PMNT-CCRD-CWDL');
  const odd = toTransaction(
    {
      transaction_amount: { amount: '5', currency: 'EUR' },
      credit_debit_indicator: 'DBIT',
      booking_date: '2026-10-02',
      bank_transaction_code: { code: 'has spaces', sub_code: 7 },
    },
    account,
  );
  assert.equal(odd.bankCode, undefined, 'a code that is not a plain code is left out');
  // A payee's address gives the place (country and town), for money out only.
  const abroad = toTransaction(
    {
      transaction_amount: { amount: '12', currency: 'EUR' },
      credit_debit_indicator: 'DBIT',
      booking_date: '2026-10-03',
      creditor: { name: 'Cafe', postal_address: { country: 'pt', town_name: ' Example  City ' } },
      merchant_category_code: '5814',
    },
    account,
  );
  assert.deepEqual(abroad.place, { country: 'PT', city: 'Example City' });
  const paidIn = toTransaction(
    {
      transaction_amount: { amount: '12', currency: 'EUR' },
      credit_debit_indicator: 'CRDT',
      booking_date: '2026-10-03',
      debtor: { name: 'Friend', postal_address: { country: 'PT' } },
    },
    account,
  );
  assert.equal(paidIn.place, undefined);
  // A transfer to someone: their address is never kept.
  const transfer = toTransaction(
    {
      transaction_amount: { amount: '30', currency: 'EUR' },
      credit_debit_indicator: 'DBIT',
      booking_date: '2026-10-03',
      creditor: { name: 'A Friend', postal_address: { country: 'PT', town_name: 'Example City' } },
      bank_transaction_code: { code: 'PMNT', sub_code: 'ICDT-STDO' },
    },
    account,
  );
  assert.equal(transfer.place, undefined);
  assert.equal(
    toTransaction({ transaction_amount: { amount: '1', currency: 'USD' }, booking_date: '2026-10-01' }, account),
    null,
    'foreign-currency rows are skipped',
  );
  assert.equal(
    toTransaction({ transaction_amount: { amount: '0', currency: 'EUR' }, booking_date: '2026-10-01' }, account),
    null,
  );
});

test('setup mistakes get a precise fix before leaving for the bank', () =>
  setup(async store => {
    const sources = createSources(store, { fetchImpl: bank.fetch, now: () => new Date('2026-10-28T12:00:00Z'), fx });
    const redirectUrl = 'http://127.0.0.1:5173/api/sources/callback';
    const attempt = async (fields, url = redirectUrl) => {
      const c = sources.connect({
        providerId: 'enablebanking',
        label: 'Example Bank',
        credentials: { ...bank.fields, ...fields },
      });
      return sources.authorize({ connectionId: c.id, redirectUrl: url }).catch(e => e.message);
    };
    assert.match(
      await attempt({ bank: 'Velmrk Bank' }),
      /no bank named “Velmrk Bank” in FI\. Did you mean: Velmark Bank/,
    );
    assert.match((await attempt({ bank: 'velmark bank' })).url, /^https:/, 'bank names match case-insensitively');
    const mismatch = await (async () => {
      const c = sources.connect({ providerId: 'enablebanking', label: 'Velmark Bank', credentials: bank.fields });
      return sources
        .authorize({ connectionId: c.id, redirectUrl: 'https://other.example/api/sources/callback' })
        .catch(e => e);
    })();
    assert.match(
      mismatch.message,
      /isn’t registered in your Enable Banking application\. It allows: http:\/\/127\.0\.0\.1:5173/,
    );
    assert.deepEqual(
      mismatch.data,
      { allowedRedirectUrls: ['http://127.0.0.1:5173/api/sources/callback'] },
      'the UI gets the allowed addresses to offer a one-click fix',
    );
    bank.app.environment = 'SANDBOX';
    try {
      assert.match(await attempt({}), /Sandbox app/);
    } finally {
      bank.app.environment = 'PRODUCTION';
    }
  }));

test('user-triggered syncs send the bank’s required PSU headers; one failing account does not hide the rest', () =>
  setup(async store => {
    store.save(empty);
    const sources = createSources(store, { fetchImpl: bank.fetch, now: () => new Date('2026-10-28T12:00:00Z'), fx });
    const c = sources.connect({ providerId: 'enablebanking', label: 'Velmark Bank', credentials: bank.fields });
    await sources.authorize({ connectionId: c.id, redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' });
    await sources.callback({ state: store.sources.get(c.id).pendingAuth.state, code: 'synthetic-code' });
    assert.deepEqual(store.sources.credentials(c.id).requiredPsuHeaders, ['Psu-Ip-Address', 'Psu-User-Agent']);

    bank.behaviour.rateLimited = true;
    bank.behaviour.cardFails = true;
    try {
      // In the background (no person present) the bank's daily limit applies and is explained.
      await assert.rejects(sources.preview({ connectionId: c.id }), /daily limit of reads for this account is used up/);
      // A person pressed Sync: headers are sent (public IP looked up, since the browser is local).
      const later = createSources(store, { fetchImpl: bank.fetch, now: () => new Date('2026-10-28T12:01:00Z'), fx });
      const result = await later.sync({ connectionId: c.id, psu: { userAgent: 'Mozilla/5.0 Test', ip: '127.0.0.1' } });
      assert.equal(result.status, 'review');
      const balanceCall = bank.calls.filter(x => x.path === '/accounts/acc-checking/balances').at(-1);
      assert.equal(balanceCall.headers['Psu-Ip-Address'], '203.0.113.7');
      assert.equal(balanceCall.headers['Psu-User-Agent'], 'Mozilla/5.0 Test');
      assert.deepEqual(
        result.preview.snapshot.accounts.map(a => a.externalId),
        ['acc-checking'],
        'the failing card is left out, the account still arrives',
      );
      assert.ok(result.preview.snapshot.warnings.some(w => w.includes('WRONG_REQUEST_PARAMETERS')));
    } finally {
      bank.behaviour.rateLimited = false;
      bank.behaviour.cardFails = false;
    }
  }));

test('bank page limits and rejected long ranges preserve honest coverage and discard abandoned pages', async () => {
  const row = id => ({
    entry_reference: id,
    booking_date: '2026-10-20',
    status: 'BOOK',
    credit_debit_indicator: 'DBIT',
    transaction_amount: { amount: '1.00', currency: 'EUR' },
  });
  const context = fetchImpl => ({
    credentials: {
      ...bank.fields,
      sessionId: 'synthetic',
      accounts: [{ uid: 'acc-checking', name: 'Synthetic', kind: 'Cash' }],
    },
    now: () => new Date('2026-10-28T12:00:00Z'),
    fetch: fetchImpl,
  });
  let pages = 0;
  const capped = await connector.read(
    context(async (url, options) => {
      if (new URL(url).pathname.endsWith('/transactions')) {
        pages++;
        return new Response(JSON.stringify({ transactions: [row(`page-${pages}`)], continuation_key: String(pages) }));
      }
      return bank.fetch(url, options);
    }),
  );
  assert.equal(pages, 50);
  assert.equal(capped.transactionCoverage[0].status, 'partial');
  assert.match(capped.warnings.join(' '), /history is incomplete/);
  pages = 0;
  const fallback = await connector.read(
    context(async (url, options) => {
      if (new URL(url).pathname.endsWith('/transactions')) {
        pages++;
        if (pages === 1) {
          return new Response(JSON.stringify({ transactions: [row('discard-me')], continuation_key: 'next' }));
        }
        if (pages === 2) return new Response(JSON.stringify({ error: 'WRONG_TRANSACTIONS_PERIOD' }), { status: 400 });
        return new Response(JSON.stringify({ transactions: [row('recent')] }));
      }
      return bank.fetch(url, options);
    }),
  );
  assert.deepEqual(
    fallback.transactions.map(t => t.externalId),
    ['recent'],
  );
  assert.equal(fallback.transactionCoverage[0].from, '2026-07-30');
  assert.equal(fallback.transactionCoverage[0].to, '2026-10-28');
  assert.equal(fallback.transactionCoverage[0].status, 'complete');
});

test('a fault of the bank’s own keeps the whole period for the next sync, instead of settling for 90 days', async () => {
  const asked = [];
  const read = await connector.read({
    credentials: {
      ...bank.fields,
      sessionId: 'synthetic',
      accounts: [{ uid: 'acc-checking', name: 'Synthetic', kind: 'Cash' }],
    },
    now: () => new Date('2026-10-28T12:00:00Z'),
    fetch: async (url, options) => {
      const { pathname, searchParams } = new URL(url);
      if (!pathname.endsWith('/transactions')) return bank.fetch(url, options);
      asked.push(searchParams.get('date_from'));
      return new Response('{}', { status: 500 });
    },
  });
  assert.deepEqual(asked, ['2024-10-28']);
  assert.equal(read.transactionCoverage[0].status, 'missing');
});

test('an account in a currency without a daily rate waits for one typed by hand; the others are saved', () =>
  setup(async store => {
    store.save(empty);
    const now = () => new Date('2026-10-28T12:00:00Z');
    const rates = {
      toEUR: async code => {
        if (code === 'NGN') throw Object.assign(Error('No daily reference rate for NGN.'), { noRate: true });
        return { fx: '1', fxDate: '2026-10-28', fxProvider: 'test' };
      },
    };
    let clock = now();
    const account = (id, currency) => ({
      externalId: id,
      name: id,
      institution: 'Example',
      kind: 'Cash',
      currency,
      amount: '100.00',
      asOf: clock.toISOString(),
    });
    const simple = {
      manifest: { id: 'simple', version: 1, name: 'Simple', auth: { type: 'api-keys' }, provides: ['balances'] },
      validate: () => ({}),
      read: async () => ({
        version: 1,
        fetchedAt: clock.toISOString(),
        accounts: [account('Dollars', 'USD'), account('Naira', 'NGN'), account('Dirham', 'AED')],
        warnings: [],
      }),
    };
    const options = { fetchImpl: bank.fetch, now: () => clock, fx: rates, connectors: new Map([['simple', simple]]) };
    const sources = createSources(store, options);
    const { id } = sources.connect({ providerId: 'simple', label: 'Simple', credentials: {} });
    const preview = await sources.preview({ connectionId: id });
    assert.deepEqual(
      preview.snapshot.accounts.map(a => a.name),
      ['Dollars', 'Naira'],
      'one in a currency Olvos doesn’t know is left out, not the whole source',
    );
    assert.match(preview.snapshot.warnings.join(), /Dirham is in AED/);
    const mappings = ['Dollars', 'Naira'].map(externalAccountId => ({ externalAccountId, accountId: 'new' }));
    const first = await sources.apply({ connectionId: id, previewId: preview.id, fxMode: 'auto', mappings });
    assert.match(first.warnings.join(), /Naira wasn’t saved: NGN has no daily exchange rate/);
    assert.deepEqual(
      store.get().accounts.map(a => a.name),
      ['Dollars'],
    );
    const naira = { connectionId: id, previewId: preview.id, mappings: mappings.slice(1) };
    await sources.apply({ ...naira, fxMode: 'manual', fx: '0.0006', fxDate: '2026-10-28' });
    clock = new Date('2026-10-29T12:00:00Z');
    assert.equal((await sources.sync({ connectionId: id })).status, 'synced');
    const saved = store.get().accounts.find(a => a.currency === 'NGN');
    assert.deepEqual([saved.asOf, saved.fx], ['2026-10-29', '0.0006'], 'later syncs keep the typed rate');
  }));

test('a bank history longer than one sync reads is finished by the next ones, whichever way the bank lists it', async t => {
  const { fetch: fixture } = bank;
  // Five rows a page over two years: 146 pages, so three syncs. Every third day has two equal charges with no reference.
  const DAY = 86_400_000;
  const first = Date.parse('2024-10-29');
  const all = Array.from({ length: 730 }, (_, i) => {
    const date = new Date(first + Math.floor(i / 3) * 3 * DAY).toISOString().slice(0, 10);
    return {
      ...(i % 3 === 0 ? { entry_reference: `row-${i}` } : {}),
      booking_date: date,
      status: 'BOOK',
      credit_debit_indicator: 'DBIT',
      transaction_amount: { amount: i % 3 === 0 ? `${i + 1}.00` : '5.00', currency: 'EUR' },
      remittance_information: ['COFFEE'],
    };
  });
  for (const order of ['newest first', 'oldest first']) {
    await t.test(order, () =>
      setup(async store => {
        store.save(empty);
        let clock = Date.parse('2026-10-28T12:00:00Z');
        const asked = [];
        let refuse = false;
        const fetchImpl = async (url, options) => {
          const u = new URL(url);
          if (u.pathname !== '/accounts/acc-checking/transactions') return fixture(url, options);
          const q = Object.fromEntries(u.searchParams);
          asked.push(q);
          // The bank refuses everything older than its recent week, as some do a while after sign-in.
          if (refuse && q.date_from < '2026-10-01') {
            return new Response(JSON.stringify({ error: 'WRONG_TRANSACTIONS_PERIOD' }), { status: 400 });
          }
          const rows = all.filter(r => r.booking_date >= q.date_from && r.booking_date <= q.date_to);
          if (order === 'newest first') rows.reverse();
          const at = Number(q.continuation_key ?? 0);
          const more = at + 5 < rows.length;
          return new Response(
            JSON.stringify({
              transactions: rows.slice(at, at + 5),
              ...(more ? { continuation_key: String(at + 5) } : {}),
            }),
          );
        };
        const sources = createSources(store, { fetchImpl, now: () => new Date(clock), fx });
        const { id } = sources.connect({ providerId: 'enablebanking', label: 'Bank', credentials: bank.fields });
        await sources.authorize({ connectionId: id, redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' });
        await sources.callback({ state: store.sources.get(id).pendingAuth.state, code: 'synthetic-code' });
        const preview = await sources.preview({ connectionId: id });
        assert.equal(asked.length, 50);
        assert.match(preview.snapshot.warnings.join(' '), /Everyday.*: history is incomplete/);
        await sources.apply({
          connectionId: id,
          previewId: preview.id,
          fxMode: 'auto',
          mappings: preview.snapshot.accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
        });
        const account = store.accounts().accounts.find(a => a.source?.externalAccountId === 'acc-checking').id;
        const kept = () => store.transactions.forAccount(account).length;
        assert.equal(kept(), 250);
        assert.doesNotMatch(JSON.stringify(sources.list()), /transactionsUnread/, 'the app is not sent it');

        // A refusal of the older days keeps the new ones, and the place to go on from.
        clock += DAY;
        refuse = true;
        const refused = await sources.sync({ connectionId: id });
        assert.equal(refused.status, 'synced');
        const before = store.sources.get(id).transactionsUnread['acc-checking'];
        if (order === 'newest first') assert.match(refused.warnings.join(' '), /older transactions couldn't be read/);
        assert.ok(before, 'still to be read');
        refuse = false;

        for (let i = 0; i < 3; i++) {
          clock += DAY;
          asked.length = 0;
          assert.equal((await sources.sync({ connectionId: id })).status, 'synced');
          assert.ok(asked.length <= 50, 'never more than a sync may read');
        }
        assert.equal(kept(), all.length, 'every row, each once');
        assert.equal(store.sources.get(id).transactionsUnread['acc-checking'], null);
        clock += DAY;
        asked.length = 0;
        const done = await sources.sync({ connectionId: id });
        assert.ok(asked.length <= 4, 'only the recent days are asked for once all is read');
        assert.doesNotMatch(done.warnings.join(' '), /incomplete/);
      }),
    );
  }
});

test('many pages for few days are finished too: a sync that got no further reads more the next time', async t => {
  const { fetch: fixture } = bank;
  const DAY = 86_400_000;
  const run = async ({ count, perDay, first = '2026-09-01', newest = true, circle = false, syncs }) => {
    let result;
    await setup(async store => {
      store.save(empty);
      let clock = Date.parse('2026-10-28T12:00:00Z');
      let asked = 0;
      const rows = Array.from({ length: count }, (_, i) => ({
        entry_reference: `row-${i}`,
        booking_date: new Date(Date.parse(first) + Math.floor(i / perDay) * DAY).toISOString().slice(0, 10),
        status: 'BOOK',
        credit_debit_indicator: 'DBIT',
        transaction_amount: { amount: '1.00', currency: 'EUR' },
      }));
      const fetchImpl = async (url, options) => {
        const u = new URL(url);
        if (u.pathname !== '/accounts/acc-checking/transactions') return fixture(url, options);
        asked++;
        const q = Object.fromEntries(u.searchParams);
        const listed = rows.filter(r => r.booking_date >= q.date_from && r.booking_date <= q.date_to);
        if (newest) listed.reverse();
        const at = circle ? 0 : Number(q.continuation_key ?? 0);
        const key = circle ? 'same' : at + 5 < listed.length ? String(at + 5) : null;
        return new Response(JSON.stringify({ transactions: listed.slice(at, at + 5), continuation_key: key }));
      };
      const sources = createSources(store, { fetchImpl, now: () => new Date(clock), fx });
      const { id } = sources.connect({ providerId: 'enablebanking', label: 'Bank', credentials: bank.fields });
      await sources.authorize({ connectionId: id, redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' });
      await sources.callback({ state: store.sources.get(id).pendingAuth.state, code: 'synthetic-code' });
      const preview = await sources.preview({ connectionId: id });
      await sources.apply({
        connectionId: id,
        previewId: preview.id,
        fxMode: 'auto',
        mappings: preview.snapshot.accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
      });
      const account = store.accounts().accounts.find(a => a.source?.externalAccountId === 'acc-checking').id;
      let warnings = [];
      let most = 0;
      for (let i = 0; i < syncs; i++) {
        clock += DAY;
        asked = 0;
        ({ warnings } = await sources.sync({ connectionId: id }));
        most = Math.max(most, asked);
      }
      result = {
        kept: store.transactions.forAccount(account).length,
        unread: store.sources.get(id).transactionsUnread['acc-checking'],
        warnings: warnings.join(' '),
        most,
      };
    });
    return result;
  };
  for (const [name, options] of Object.entries({
    'six days, newest first': { count: 255, perDay: 43, syncs: 3 },
    'six days, oldest first': { count: 255, perDay: 43, newest: false, syncs: 3 },
    'one day': { count: 255, perDay: 255, syncs: 3 },
    // Said to be incomplete until the busy days leave the week each sync reads again.
    'the last days, newest first': { count: 900, perDay: 300, first: '2026-10-26', syncs: 12 },
    'two busy weeks, oldest first': { count: 1400, perDay: 100, newest: false, syncs: 6 },
  })) {
    await t.test(name, async () => {
      const { kept, unread, warnings } = await run(options);
      assert.equal(kept, options.count, 'every row, each once');
      assert.equal(unread, null);
      assert.doesNotMatch(warnings, /incomplete/);
    });
  }
  await t.test('more than can ever be read says so, and stays within its limit', async () => {
    const { most, unread, warnings } = await run({ count: 2500, perDay: 2500, syncs: 6 });
    assert.ok(most <= 400);
    assert.ok(unread);
    assert.match(warnings, /couldn’t all be read from this bank/);
  });
  await t.test('a list that goes round in circles is left at once', async () => {
    const { most, unread } = await run({ count: 20, perDay: 1, circle: true, syncs: 6 });
    assert.ok(most <= 4, `${most} requests`);
    assert.ok(unread);
  });
});

test('the days a cut-short listing left are known from the order of its pages', () => {
  const days = pages => unreadDays('2026-01-01', '2026-10-28', pages);
  assert.deepEqual(days([['2026-10-28', '2026-10-20'], [], ['2026-08-10', '2026-08-01']]), {
    from: '2026-01-01',
    to: '2026-08-08',
  });
  assert.deepEqual(days([['2026-01-02'], ['2026-03-10', '2026-03-20']]), { from: '2026-03-13', to: '2026-10-28' });
  // One day only, no dates, or out of order: nothing says where it stopped, so every day is still to be read.
  for (const pages of [[], [[]], [['2026-05-01'], ['2026-05-01']], [['2026-05-10'], ['2026-05-01', '2026-05-20']]]) {
    assert.deepEqual(days(pages), { from: '2026-01-01', to: '2026-10-28' });
  }
});

// As the app does it: every request answers for the person signed in (server/access/viewer.mjs), who may only add
// transactions to accounts they can see. A new account has to exist before its transactions arrive.
for (const viewer of [
  { id: 'admin', role: 'admin', mode: 'me' },
  { id: 'admin', role: 'admin', mode: 'household' },
  { id: 'sam', role: 'member', mode: 'me' },
]) {
  test(`a signed-in ${viewer.role} (${viewer.mode}) can bring in a new account with its transactions`, () =>
    setup(async store => {
      store.save(empty);
      const sources = createSources(store, { fetchImpl: bank.fetch, now: () => new Date('2026-10-28T12:00:00Z'), fx });
      await asViewer(viewer, async () => {
        const connection = sources.connect({
          providerId: 'enablebanking',
          label: 'Example Bank',
          credentials: bank.fields,
        });
        await sources.authorize({
          connectionId: connection.id,
          redirectUrl: 'http://127.0.0.1:5173/api/sources/callback',
        });
        await sources.callback({ state: store.sources.get(connection.id).pendingAuth.state, code: 'synthetic-code' });
        const first = await sources.sync({ connectionId: connection.id });
        // One new account, the others left out: the review's usual first save.
        const [one, ...rest] = first.preview.snapshot.accounts;
        const applied = await sources.apply({
          connectionId: connection.id,
          previewId: first.preview.id,
          fxMode: 'auto',
          mappings: [
            { externalAccountId: one.externalId, accountId: 'new' },
            ...rest.map(a => ({ externalAccountId: a.externalId, accountId: 'skip' })),
          ],
        });
        const accounts = store.accounts().accounts;
        assert.equal(accounts.length, 1, 'the account is there, for the person who brought it in');
        assert.ok(store.transactions.forAccount(accounts[0].id).length > 0, 'with its transactions');
        assert.ok(applied.added > 0);
        // The accounts declined in this review are remembered as declined, so a later review doesn't ask again.
        const mappings = store.sources.get(connection.id).accountMappings;
        assert.ok(rest.length > 0);
        for (const a of rest) assert.equal(mappings[a.externalId], 'skip');
      });
    }));
}

test('removing one account of a source stops it coming back, and the others keep syncing', () =>
  setup(async store => {
    store.save(empty);
    let clock = new Date('2026-10-28T12:00:00Z');
    const sources = createSources(store, { fetchImpl: bank.fetch, now: () => clock, fx });
    const connection = sources.connect({
      providerId: 'enablebanking',
      label: 'Example Bank',
      credentials: bank.fields,
    });
    await sources.authorize({ connectionId: connection.id, redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' });
    await sources.callback({ state: store.sources.get(connection.id).pendingAuth.state, code: 'synthetic-code' });
    const first = await sources.sync({ connectionId: connection.id });
    await sources.apply({
      connectionId: connection.id,
      previewId: first.preview.id,
      fxMode: 'auto',
      mappings: first.preview.snapshot.accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
    });
    const [gone, kept] = store.accounts().accounts;
    await sources.forgetAccount({ accountId: gone.id, rows: store.transactions.revision(gone.id) });
    assert.deepEqual(
      store.accounts().accounts.map(a => a.id),
      [kept.id],
    );
    assert.ok(
      store.transactions.all().every(t => t.accountId !== gone.id),
      'its transactions go too',
    );
    clock = new Date(clock.getTime() + 2 * 60_000); // past the wait between refreshes
    const again = await sources.sync({ connectionId: connection.id, psu: true });
    assert.equal(again.status, 'synced', 'no review: the removed account is remembered');
    assert.deepEqual(
      store.accounts().accounts.map(a => a.id),
      [kept.id],
    );
    await assert.rejects(sources.forgetAccount({ accountId: 'missing' }), /isn’t from a connected source/);
    const mappings = store.sources.get(connection.id).accountMappings;
    assert.equal(Object.values(mappings).filter(v => v === 'skip').length, 1);
  }));

test('a bank row with no description or payer takes the bank’s note, and says which fields it came with, never their contents', async () => {
  const account = { externalId: 'card', currency: 'EUR' };
  const noted = toTransaction(
    {
      transaction_amount: { amount: '12', currency: 'EUR' },
      credit_debit_indicator: 'CRDT',
      booking_date: '2026-11-10',
      note: '  SAMPLE  CAFE ',
    },
    account,
  );
  assert.equal(noted.description, 'SAMPLE CAFE');
  // Identified by its content: the same row without its note has the same identity.
  const plain = toTransaction(
    {
      transaction_amount: { amount: '12', currency: 'EUR' },
      credit_debit_indicator: 'CRDT',
      booking_date: '2026-11-10',
    },
    account,
  );
  assert.equal(noted.externalId, plain.externalId);
  assert.equal(noted.bankFields, undefined, 'a named row needs no list of fields');
  const bare = toTransaction(
    {
      transaction_amount: { amount: '12', currency: 'EUR' },
      credit_debit_indicator: 'CRDT',
      booking_date: '2026-11-10',
      entry_reference: 'ref-1',
      creditor: { name: 'Somebody' },
      debtor: {},
      remittance_information: [],
    },
    account,
  );
  assert.equal(bare.description, 'Bank transaction');
  assert.deepEqual(bare.bankFields, ['creditor.name', 'entry_reference']);
  assert.ok(!JSON.stringify(bare.bankFields).includes('Somebody'));

  const kept = [
    { id: 'k1', externalId: 'e1', description: 'Bank transaction', bankFields: ['entry_reference'] },
    { id: 'k2', externalId: 'e2', description: 'Renamed by hand' },
    { id: 'k3', externalId: 'e3', description: 'Bank transaction' },
    { id: 'k4', externalId: 'e4', description: 'Bank transaction', bankFields: ['entry_reference'] },
  ];
  const fetched = [
    { externalId: 'e1', description: 'SAMPLE CAFE' },
    { externalId: 'e2', description: 'SAMPLE SHOP' },
    { externalId: 'e3', description: 'Bank transaction', bankFields: ['creditor.name'] },
    { externalId: 'e4', description: 'Bank transaction', bankFields: ['entry_reference'] },
  ];
  const changed = Object.fromEntries(renamedRows(kept, fetched).map(r => [r.id, r]));
  assert.deepEqual(Object.keys(changed).sort(), ['k1', 'k3']);
  assert.equal(changed.k1.description, 'SAMPLE CAFE');
  assert.equal('bankFields' in changed.k1, false);
  assert.deepEqual(changed.k3.bankFields, ['creditor.name']);
});

test('a card line listed with no name is looked up once at the bank; its identity stays, and the lookups are capped', async () => {
  const row = (id, extra = {}) => ({
    entry_reference: id,
    transaction_id: `detail-${id}`,
    booking_date: '2026-10-20',
    status: 'BOOK',
    credit_debit_indicator: 'DBIT',
    transaction_amount: { amount: '1.00', currency: 'EUR' },
    bank_transaction_code: { description: 'Card purchase' },
    ...extra,
  });
  const asked = [];
  const listed = [
    row('a'),
    row('b', { creditor: { name: 'Synthetic Shop' } }),
    row('c', { transaction_id: null }),
    row('d'),
    row('p', { status: 'PDNG' }),
    ...Array.from({ length: 60 }, (_, i) => row(`many-${i}`)),
  ];
  const context = psu => ({
    ...(psu ? { psu: { userAgent: 'Synthetic', ip: '8.8.4.4' } } : {}),
    credentials: {
      ...bank.fields,
      sessionId: 'synthetic',
      accounts: [{ uid: 'acc-checking', name: 'Synthetic', kind: 'Cash' }],
    },
    now: () => new Date('2026-10-28T12:00:00Z'),
    fetch: async (url, options) => {
      const path = new URL(url).pathname;
      const detail = /\/transactions\/(.+)$/.exec(path);
      if (detail) {
        asked.push(decodeURIComponent(detail[1]));
        // One has a name in its details, one has none there either, the next fails: the sync goes on, the asking stops.
        if (detail[1] === 'detail-a') {
          return new Response(
            JSON.stringify({
              ...row('other-id'),
              creditor: { name: 'Example Bakery' },
              merchant_category_code: '5462',
            }),
          );
        }
        if (detail[1] === 'detail-d') return new Response(JSON.stringify(row('d')));
        return new Response(JSON.stringify({ error: 'NOT_SUPPORTED' }), { status: 400 });
      }
      if (path.endsWith('/transactions')) return new Response(JSON.stringify({ transactions: listed }));
      return bank.fetch(url, options);
    },
  });
  // A sync nobody asked for (the daily one) makes no such calls: a bank allows few of those a day.
  await connector.read(context(false));
  assert.equal(asked.length, 0);
  const result = await connector.read(context(true));
  const byId = Object.fromEntries(result.transactions.map(t => [t.externalId, t]));
  assert.equal(byId.a.description, 'Example Bakery');
  assert.equal(byId.a.counterparty, 'Example Bakery');
  assert.equal(byId.a.mcc, '5462');
  assert.equal(byId.b.description, 'Synthetic Shop', 'already named: not asked about');
  assert.equal(byId.c.description, 'Card purchase', 'no way to ask: left as listed');
  assert.equal(byId.d.description, 'Card purchase', 'nothing more in its details');
  assert.ok(!asked.includes('detail-b') && !asked.includes('null'));
  assert.deepEqual(
    asked,
    ['detail-a', 'detail-d', 'detail-many-0'],
    'a failure ends the asking for this sync; a pending row is never asked about',
  );
  assert.equal(result.transactions.length, listed.length, 'every row is kept, under the identity the list gave it');
});

test('during the pause after a read, a sync answers from that read: its review, then up to date once saved', () =>
  setup(async store => {
    store.save(empty);
    let clock = new Date('2026-10-28T12:00:00Z');
    const sources = createSources(store, { fetchImpl: bank.fetch, now: () => clock, fx });
    const connection = sources.connect({
      providerId: 'enablebanking',
      label: 'Example Bank',
      credentials: bank.fields,
    });
    await sources.authorize({ connectionId: connection.id, redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' });
    await sources.callback({ state: store.sources.get(connection.id).pendingAuth.state, code: 'synthetic-code' });
    const first = await sources.sync({ connectionId: connection.id });
    assert.equal(first.status, 'review');
    const reads = bank.calls.length;
    const again = await sources.sync({ connectionId: connection.id });
    assert.equal(again.status, 'review', 'still something to confirm, not a wait');
    assert.equal(again.preview.id, first.preview.id, 'the same read');
    assert.equal(bank.calls.length, reads, 'nothing read again');

    await sources.apply({
      connectionId: connection.id,
      previewId: first.preview.id,
      fxMode: 'auto',
      mappings: first.preview.snapshot.accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
    });
    const saved = await sources.sync({ connectionId: connection.id });
    assert.equal(saved.status, 'synced');
    assert.equal(saved.added, 0);
    assert.equal(saved.workspace.accounts.length, 2);
    assert.equal(bank.calls.length, reads, 'still nothing read again');

    // A read not saved yet (the save failed, or never ran) is no proof of being up to date: it waits.
    clock = new Date(clock.getTime() + 60_000);
    const unsaved = await sources.preview({ connectionId: connection.id });
    await assert.rejects(sources.sync({ connectionId: connection.id }), /Wait before refreshing/);
    // Nor is one saved in part: the other account still holds the figures from before.
    const [one] = unsaved.snapshot.accounts;
    await sources.apply({
      connectionId: connection.id,
      previewId: unsaved.id,
      fxMode: 'auto',
      mappings: [
        {
          externalAccountId: one.externalId,
          accountId: store.sources.get(connection.id).accountMappings[one.externalId],
        },
      ],
    });
    await assert.rejects(sources.sync({ connectionId: connection.id }), /Wait before refreshing/);

    // Access that ran out during the pause is checked again, not taken from the read before.
    clock = new Date(clock.getTime() + 60_000);
    await sources.sync({ connectionId: connection.id });
    store.sources.put({
      ...store.sources.get(connection.id),
      consentExpiresAt: new Date(clock.getTime() - 1).toISOString(),
    });
    await assert.rejects(sources.sync({ connectionId: connection.id }), /expired/);
  }));

/** Signs in at the synthetic bank: a new source, or the one named, approved again. */
async function approve(store, sources, connectionId) {
  const { id } = sources.connect({
    providerId: 'enablebanking',
    label: 'Bank',
    credentials: bank.fields,
    connectionId,
  });
  await sources.authorize({ connectionId: id, redirectUrl: 'http://127.0.0.1:5173/api/sources/callback' });
  const { error } = await sources.callback({
    state: store.sources.get(id).pendingAuth.state,
    code: 'synthetic-code',
  });
  assert.equal(error, undefined);
  return id;
}
const saveAll = (sources, connectionId, preview) =>
  sources.apply({
    connectionId,
    previewId: preview.id,
    fxMode: 'auto',
    mappings: preview.snapshot.accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
  });

/** The bank's answers with this approval's own account names (`uid`), and its fingerprints when it sends them. */
const approval = state => async (url, options) => {
  if (state.failing && /acc-checking\/transactions/.test(String(url))) {
    return new Response(JSON.stringify({ error: 'ASPSP_ERROR' }), { status: 500 });
  }
  const response = await bank.fetch(String(url).replace(state.suffix || '\0', ''), options);
  if (!String(url).endsWith('/sessions')) return response;
  const body = await response.json();
  body.accounts = body.accounts.map(a => ({
    ...a,
    uid: `${a.uid}${state.suffix}`,
    ...(state.fingerprints ? { identification_hash: `print-${a.uid}` } : {}),
  }));
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
};

for (const [name, before, after] of [
  ['with the bank’s fingerprint', true, true],
  ['approved before the fingerprint was kept', false, true],
]) {
  test(`renewing a bank’s approval finds the same accounts again, ${name}`, () =>
    setup(async store => {
      store.save(empty);
      const state = { suffix: '', fingerprints: before };
      let clock = new Date('2026-10-28T12:00:00Z');
      const sources = createSources(store, { fetchImpl: approval(state), now: () => clock, fx });
      const id = await approve(store, sources);
      await saveAll(sources, id, (await sources.sync({ connectionId: id })).preview);
      const saved = store.accounts().accounts.map(a => a.id);
      const rows = store.get().transactions.length;

      Object.assign(state, { suffix: '-renewed', fingerprints: after });
      clock = new Date('2027-04-20T12:00:00Z');
      await approve(store, sources, id);
      assert.equal((await sources.sync({ connectionId: id })).status, 'synced');
      assert.deepEqual(
        store.accounts().accounts.map(a => a.id),
        saved,
      );
      assert.equal(store.get().transactions.length, rows);
    }));
}

test('an account a renewed approval can’t match can be linked to the one it was, with nothing counted twice', () =>
  setup(async store => {
    store.save(empty);
    const state = { suffix: '', fingerprints: false };
    let clock = new Date('2026-10-28T12:00:00Z');
    const sources = createSources(store, { fetchImpl: approval(state), now: () => clock, fx });
    const id = await approve(store, sources);
    await saveAll(sources, id, (await sources.sync({ connectionId: id })).preview);
    const saved = store.accounts().accounts;
    const rows = store.get().transactions.length;
    await sources.disconnect({ connectionId: id }); // the keys go, and with them the accounts known so far
    state.suffix = '-renewed';
    clock = new Date('2027-04-20T12:00:00Z');
    await approve(store, sources, id);
    const { preview, status } = await sources.sync({ connectionId: id });
    assert.equal(status, 'review');
    await sources.apply({
      connectionId: id,
      previewId: preview.id,
      fxMode: 'auto',
      mappings: preview.snapshot.accounts.map((a, i) => ({ externalAccountId: a.externalId, accountId: saved[i].id })),
    });
    assert.deepEqual(
      store.accounts().accounts.map(a => a.id),
      saved.map(a => a.id),
    );
    assert.equal(store.get().transactions.length, rows);
  }));

test('an account whose first read of transactions failed is asked for its whole history next time', () =>
  setup(async store => {
    store.save(empty);
    const state = { suffix: '', failing: true };
    let clock = new Date('2026-10-28T12:00:00Z');
    const sources = createSources(store, { fetchImpl: approval(state), now: () => clock, fx });
    const id = await approve(store, sources);
    await saveAll(sources, id, (await sources.sync({ connectionId: id })).preview);
    assert.equal(sources.list().connections[0].transactionsSynced, undefined, 'the page has no use for it');
    state.failing = false;
    const asked = async path => {
      bank.calls.length = 0;
      await sources.sync({ connectionId: id });
      return bank.calls.find(c => c.path === path)?.query.date_from;
    };
    clock = new Date('2026-10-28T13:00:00Z');
    assert.equal(await asked('/accounts/acc-checking/transactions'), '2024-10-28');
    clock = new Date('2026-10-28T14:00:00Z');
    assert.equal(await asked('/accounts/acc-checking/transactions'), '2026-10-21', 'then only what is new');
  }));

test('two equal charges with no IDs stay two when the pending one books', () => {
  const read = states => {
    const seen = new Map();
    return states.map(pending => {
      const row = { externalId: 'content:fare' };
      markRow(row, pending, seen);
      return row.externalId;
    });
  };
  assert.deepEqual(read([true, false]), ['pending:content:fare#1', 'content:fare#1']);
  assert.deepEqual(read([false, false]), ['content:fare#1', 'content:fare#2']);
});

test('two equal pending charges without IDs stay two charges', () => {
  const seen = new Map();
  const rows = [{ externalId: 'content:same' }, { externalId: 'content:same' }];
  for (const row of rows) markRow(row, true, seen);
  assert.deepEqual(
    rows.map(r => r.externalId),
    ['pending:content:same#1', 'pending:content:same#2'],
  );
});
