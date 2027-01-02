// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Mono: bank accounts in Nigeria, Ghana, Kenya and South Africa. You use your own Mono secret key and
// link your bank on Mono's hosted page.
// Docs: https://docs.mono.co/docs/financial-data/integration-guide
import {
  balanceOf,
  collectRows,
  cutShort,
  isoDay,
  kindOf,
  listed,
  pagesFor,
  startDay,
  syncedAtOf,
  withBalance,
} from '../lib/bank.mjs';
import { memo } from '../lib/memo.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

const API = 'https://api.withmono.com';
const REACH_DAYS = 90;
const PAGES = 20;
const ddmmyyyy = day => day.split('-').reverse().join('-');
// Mono's own codes for the cedi and the Kenyan shilling.
const CODES = { GHC: 'GHS', KSH: 'KES' };

function client(ctx) {
  const http = createHttp({ provider: 'Mono', fetchImpl: ctx.fetch });
  return (path, options = {}) =>
    http.json(API + path, { ...options, headers: { 'mono-sec-key': ctx.credentials.secretKey } });
}

export default defineConnector({
  id: 'mono',
  version: 1,
  name: 'Banks via Mono',
  category: 'aggregator',
  description: 'Bank accounts in Nigeria, Ghana, Kenya and South Africa.',
  regions: ['Africa'],
  website: 'https://mono.co',
  docs: 'https://docs.mono.co/docs/financial-data/overview',
  provides: ['balances', 'transactions'],
  reach: { days: REACH_DAYS },
  auth: {
    type: 'redirect',
    stateless: true,
    steps: [
      'Create a Mono account (app.mono.co), create a Connect app with the “Financial data” product and copy its live secret key.',
      'Continue: you’ll link your bank on Mono’s secure page.',
    ],
    fields: [
      { name: 'secretKey', label: 'Live secret key', type: 'secret' },
      { name: 'email', label: 'Your email (for Mono’s customer record)', type: 'text' },
    ],
  },
  validate(input) {
    const secretKey = String(input?.secretKey ?? '').trim();
    const email = String(input?.email ?? '').trim();
    if (!/^(live|test)_sk_[A-Za-z0-9]{10,}$/.test(secretKey)) {
      throw new ConnectorError('credentials', 'Enter the Mono secret key (starts with live_sk_).');
    }
    if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new ConnectorError('credentials', 'Enter your email address.');
    }
    return { secretKey, email };
  },
  async authorize(ctx) {
    const started = await client(ctx)('/v2/accounts/initiate', {
      method: 'POST',
      body: {
        customer: { name: 'Olvos user', email: ctx.credentials.email },
        meta: { ref: ctx.state },
        scope: 'auth',
        redirect_url: ctx.redirectUrl,
      },
    });
    const url = started?.data?.mono_url;
    if (!/^https:\/\//.test(url || '')) {
      throw new ConnectorError('invalid_response', 'Mono did not return a link page.');
    }
    return { url, pending: {} };
  },
  async complete(ctx, query) {
    if (query.error || !query.code) throw new ConnectorError('authorization', 'The bank was not linked.');
    const auth = await client(ctx)('/v2/accounts/auth', { method: 'POST', body: { code: String(query.code) } });
    const id = auth?.data?.id;
    if (!id) throw new ConnectorError('invalid_response', 'Mono did not return the linked account.');
    return { credentials: { ...ctx.credentials, accounts: [...new Set([...(ctx.credentials.accounts || []), id])] } };
  },
  async read(ctx) {
    return memo(ctx, 'mono', async () => {
      const call = client(ctx);
      const warnings = [];
      const accounts = [];
      const transactions = collectRows('Mono', warnings);
      const transactionCoverage = [];
      for (const id of ctx.credentials.accounts || []) {
        const from = startDay(ctx, [id], syncedAtOf(ctx, id), REACH_DAYS);
        const pages = pagesFor(ctx, [id], PAGES);
        const a = (await call(`/v2/accounts/${id}`))?.data?.account;
        if (!a) {
          warnings.push('Mono returned nothing for one of the linked accounts, so it was left out.');
          continue;
        }
        const kind = kindOf(a.type);
        const currency = CODES[a.currency] ?? (a.currency || 'NGN');
        const name = `${a.name || 'Account'}${a.account_number ? ` ••${String(a.account_number).slice(-4)}` : ''}`;
        const account = {
          externalId: id,
          name,
          institution: a.institution?.name || 'Mono',
          kind,
          currency,
          ...balanceOf(kind, a.balance == null ? null : Number(a.balance) / 100, currency, name, warnings),
          asOf: ctx.now().toISOString(),
        };
        if (!withBalance([account], warnings).length) continue;
        accounts.push(account);
        let url = `/v2/accounts/${id}/transactions?paginate=true&start=${ddmmyyyy(from)}&end=${ddmmyyyy(isoDay(ctx.now()))}`;
        for (let page = 0; page < pages && url; page++) {
          const data = await call(url);
          for (const t of data?.data ?? []) {
            transactions.add({
              id: t.id,
              accountExternalId: id,
              date: String(t.date).slice(0, 10),
              amount: ((t.type === 'debit' ? -1 : 1) * Math.abs(Number(t.amount))) / 100,
              currency,
              description: t.narration,
              category: t.category,
            });
          }
          const next = data?.meta?.paging?.next;
          url = next ? new URL(next).pathname + new URL(next).search : null;
        }
        if (url) warnings.push(cutShort(name));
        transactionCoverage.push(...listed(ctx, { ids: [id], from, pages, usual: PAGES, more: Boolean(url) }));
      }
      if (!accounts.length) throw new ConnectorError('provider', 'Mono returned no accounts.');
      return {
        version: 1,
        fetchedAt: ctx.now().toISOString(),
        accounts,
        transactions: transactions.done(),
        ...(transactionCoverage.length ? { transactionCoverage } : {}),
        warnings,
      };
    });
  },
});
