// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Plaid: 12,000+ banks in the US, Canada, UK and parts of Europe. You use your own Plaid keys; you sign
// in to your bank through Plaid's hosted page, then Olvos reads balances and transactions.
// Docs: https://plaid.com/docs/link/hosted-link/ · https://plaid.com/docs/api/products/transactions/
import { randomUUID } from 'node:crypto';

import {
  balanceAmount,
  collectRows,
  cutShort,
  daysAgo,
  isoDay,
  kindOf,
  label,
  listed,
  pagesFor,
  withBalance,
} from '../lib/bank.mjs';
import { memo } from '../lib/memo.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

const HOSTS = { production: 'https://production.plaid.com', sandbox: 'https://sandbox.plaid.com' };

const REACH_DAYS = 730;
const PAGES = 50; // of 500 rows

// Plaid's documented error codes that a person can act on.
function explain(status, body) {
  if (['ITEM_LOGIN_REQUIRED', 'ACCESS_NOT_GRANTED', 'USER_PERMISSION_REVOKED'].includes(body?.error_code)) {
    return ['consent_expired', 'Your bank asks you to sign in again. Reconnect this source.'];
  }
  if (['INVALID_API_KEYS', 'INVALID_ACCESS_TOKEN'].includes(body?.error_code)) {
    return ['authentication', 'Plaid rejected the client ID or secret. Check them, or reconnect.'];
  }
  if (body?.error_type === 'RATE_LIMIT_EXCEEDED') {
    return ['rate_limit', 'Plaid is limiting requests. Wait a minute before trying again.'];
  }
  return null;
}

function client(ctx) {
  const http = createHttp({ provider: 'Plaid', fetchImpl: ctx.fetch, explain });
  const host = HOSTS[ctx.credentials.environment] || HOSTS.production;
  return (path, body) =>
    http.json(host + path, {
      method: 'POST',
      body: { client_id: ctx.credentials.clientId, secret: ctx.credentials.secret, ...body },
    });
}

export default defineConnector({
  id: 'plaid',
  version: 1,
  name: 'Banks via Plaid',
  category: 'aggregator',
  description: 'Bank accounts, credit cards and loans from 12,000+ institutions in the US, Canada, UK and Europe.',
  regions: ['United States', 'Canada', 'United Kingdom', 'Europe'],
  website: 'https://plaid.com',
  docs: 'https://plaid.com/docs/quickstart/',
  provides: ['balances', 'transactions'],
  reach: { days: REACH_DAYS },
  auth: {
    type: 'redirect',
    stateless: true,
    steps: [
      'Create a Plaid account (dashboard.plaid.com) and request Production access (the free trial includes a few live connections).',
      'Copy your client ID and Production secret.',
      'Continue: you’ll sign in to your bank on Plaid’s secure page.',
    ],
    fields: [
      { name: 'clientId', label: 'Client ID', type: 'text' },
      { name: 'secret', label: 'Secret', type: 'secret' },
      { name: 'countries', label: 'Countries (2 letters)', type: 'text', placeholder: 'US', optional: true },
      {
        name: 'environment',
        label: 'Environment',
        type: 'text',
        placeholder: 'production',
        optional: true,
        help: 'production or sandbox',
      },
    ],
  },
  validate(input) {
    const clientId = String(input?.clientId ?? '').trim();
    const secret = String(input?.secret ?? '').trim();
    const countries = String(input?.countries || 'US')
      .toUpperCase()
      .split(/[\s,]+/)
      .filter(Boolean);
    const environment = String(input?.environment || 'production').toLowerCase();
    if (!/^[a-f0-9]{24}$/i.test(clientId) || secret.length < 20) {
      throw new ConnectorError('credentials', 'Enter the Plaid client ID and secret from your Plaid dashboard.');
    }
    if (countries.some(c => !/^[A-Z]{2}$/.test(c))) {
      throw new ConnectorError('credentials', 'Countries are two-letter codes, e.g. US, CA, GB.');
    }
    if (!HOSTS[environment]) throw new ConnectorError('credentials', 'Environment is production or sandbox.');
    return { clientId, secret, countries, environment };
  },
  async authorize(ctx) {
    const link = await client(ctx)('/link/token/create', {
      client_name: 'Olvos',
      user: { client_user_id: `olvos-${randomUUID()}` },
      products: ['transactions'],
      // The most Plaid gives; left out, it is 90 days, and it can't be asked for later.
      transactions: { days_requested: REACH_DAYS },
      country_codes: ctx.credentials.countries,
      language: 'en',
      hosted_link: { completion_redirect_uri: ctx.redirectUrl },
    });
    if (!/^https:\/\//.test(link?.hosted_link_url || '')) {
      throw new ConnectorError('invalid_response', 'Plaid did not return a sign-in link.');
    }
    return { url: link.hosted_link_url, pending: { linkToken: link.link_token } };
  },
  async complete(ctx, query) {
    if (query.error) throw new ConnectorError('authorization', 'The bank connection was not completed.');
    const call = client(ctx);
    const session = await call('/link/token/get', { link_token: ctx.pending?.linkToken });
    const publicToken =
      session?.link_sessions?.[0]?.results?.item_add_results?.[0]?.public_token ||
      session?.results?.item_add_results?.[0]?.public_token;
    if (!publicToken) {
      throw new ConnectorError('authorization', 'Plaid has no completed bank connection for this sign-in. Try again.');
    }
    const exchanged = await call('/item/public_token/exchange', { public_token: publicToken });
    return { credentials: { ...ctx.credentials, accessToken: exchanged.access_token } };
  },
  async read(ctx) {
    return memo(ctx, 'plaid', async () => {
      const call = client(ctx);
      const warnings = [];
      const answer = await call('/accounts/balance/get', { access_token: ctx.credentials.accessToken });
      const read = (answer?.accounts ?? [])
        .filter(a => a.balances?.iso_currency_code)
        .map(a => {
          const kind = kindOf(a.type);
          const name = `${a.name}${a.mask ? ` ••${a.mask}` : ''}`;
          const currency = a.balances.iso_currency_code;
          return {
            externalId: a.account_id,
            name,
            institution: 'Plaid',
            kind,
            currency,
            // Documented: what is owed is positive, and a negative figure is the lender's debt to the holder.
            amount: balanceAmount(kind, a.balances.current ?? a.balances.available, currency, name, warnings, {
              owed: 'positive',
            }),
            asOf: ctx.now().toISOString(),
          };
        });
      const accounts = withBalance(read, warnings);
      if (!accounts.length) throw new ConnectorError('provider', 'Plaid returned no accounts.');
      const byId = new Map(accounts.map(a => [a.externalId, a]));
      const transactions = collectRows('Plaid', warnings);
      const ids = [...byId.keys()];
      const pages = pagesFor(ctx, ids, PAGES);
      let cursor;
      let more = false;
      for (let page = 0; page < pages; page++) {
        const sync = await call('/transactions/sync', {
          access_token: ctx.credentials.accessToken,
          ...(cursor ? { cursor } : {}),
          count: 500,
        });
        for (const t of sync?.added ?? []) {
          const account = byId.get(t.account_id);
          if (!account || t.pending) continue;
          // Plaid amounts are positive for money leaving the account.
          transactions.add(
            {
              id: t.transaction_id,
              accountExternalId: account.externalId,
              date: t.date,
              amount: -Number(t.amount),
              currency: t.iso_currency_code || account.currency,
              description: t.merchant_name || t.name,
              category: label(t.personal_finance_category?.primary),
              counterparty: t.merchant_name,
              // Where a card was used, when Plaid knows: country, town and point.
              place: t.location && {
                country: t.location.country,
                city: t.location.city,
                lat: t.location.lat,
                lon: t.location.lon,
              },
            },
            account.currency,
          );
        }
        cursor = sync?.next_cursor;
        more = Boolean(sync?.has_more);
        if (!more) break;
      }
      if (more) warnings.push(cutShort('Plaid'));
      const transactionCoverage = listed(ctx, {
        ids,
        from: isoDay(daysAgo(ctx, REACH_DAYS)),
        pages,
        usual: PAGES,
        more,
      });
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
