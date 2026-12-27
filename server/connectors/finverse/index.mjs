// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Finverse: banks and cards across Asia (Hong Kong, Singapore, the Philippines, Vietnam, Indonesia,
// Malaysia and more). You use your own Finverse app credentials and sign in through Finverse Link.
// Docs: https://docs.finverse.com
import { balanceAmount, collectRows, cutShort, isoDay, kindOf, listed, pagesFor, withBalance } from '../lib/bank.mjs';
import { memo } from '../lib/memo.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

const API = 'https://api.prod.finverse.net';
const PAGE = 500;
const PAGES = 10;

function client(ctx) {
  const http = createHttp({ provider: 'Finverse', fetchImpl: ctx.fetch });
  const customerToken = async () => {
    const t = await http.json(`${API}/auth/customer/token`, {
      method: 'POST',
      body: {
        client_id: ctx.credentials.clientId,
        client_secret: ctx.credentials.clientSecret,
        customer_app_id: ctx.credentials.customerAppId,
        grant_type: 'client_credentials',
      },
    });
    const token = t?.access_token || t?.customer_token;
    if (!token) throw new ConnectorError('authentication', 'Finverse did not accept the app credentials.');
    return token;
  };
  return { http, customerToken };
}

export default defineConnector({
  id: 'finverse',
  version: 1,
  name: 'Banks via Finverse',
  category: 'aggregator',
  description:
    'Bank accounts and cards across Asia: Hong Kong, Singapore, the Philippines, Vietnam, Indonesia, Malaysia and more.',
  regions: ['Asia'],
  website: 'https://www.finverse.com',
  docs: 'https://docs.finverse.com',
  provides: ['balances', 'transactions'],
  reach: { all: true },
  auth: {
    type: 'redirect',
    steps: [
      'Create a Finverse developer account and app; request live (not test) access for data.',
      'Register this redirect URL in the app: {redirectUrl}',
      'Copy the customer app ID, client ID and client secret, then continue to sign in through Finverse Link.',
    ],
    fields: [
      { name: 'customerAppId', label: 'Customer app ID', type: 'text' },
      { name: 'clientId', label: 'Client ID', type: 'text' },
      { name: 'clientSecret', label: 'Client secret', type: 'secret' },
    ],
  },
  async authorize(ctx) {
    const { http, customerToken } = client(ctx);
    const link = await http.json(`${API}/link/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await customerToken()}` },
      body: {
        client_id: ctx.credentials.clientId,
        user_id: 'olvos-user',
        redirect_uri: ctx.redirectUrl,
        state: ctx.state,
        grant_type: 'client_credentials',
        response_mode: 'form_post',
        response_type: 'code',
        ui_mode: 'redirect',
      },
    });
    if (!/^https:\/\//.test(link?.link_url || '')) {
      throw new ConnectorError('invalid_response', 'Finverse did not return a Link page.');
    }
    return { url: link.link_url, pending: {} };
  },
  async complete(ctx, query) {
    if (query.error || !query.code) throw new ConnectorError('authorization', 'The bank sign-in was not completed.');
    const { http, customerToken } = client(ctx);
    const token = await http.json(`${API}/auth/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await customerToken()}` },
      body: {
        client_id: ctx.credentials.clientId,
        code: String(query.code),
        redirect_uri: ctx.redirectUrl,
        grant_type: 'authorization_code',
      },
    });
    if (!token?.access_token) throw new ConnectorError('invalid_response', 'Finverse did not return an access token.');
    return {
      credentials: { ...ctx.credentials, accessToken: token.access_token, refreshToken: token.refresh_token || null },
    };
  },
  async read(ctx) {
    return memo(ctx, 'finverse', async () => {
      const { http } = client(ctx);
      let accessToken = ctx.credentials.accessToken;
      if (ctx.credentials.refreshToken) {
        const refreshed = await http
          .json(`${API}/auth/token/refresh`, { method: 'POST', body: { refresh_token: ctx.credentials.refreshToken } })
          .catch(() => null);
        if (refreshed?.access_token) {
          accessToken = refreshed.access_token;
          await ctx.updateCredentials?.({
            ...ctx.credentials,
            accessToken,
            refreshToken: refreshed.refresh_token || ctx.credentials.refreshToken,
          });
        }
      }
      const get = path => http.json(API + path, { headers: { Authorization: `Bearer ${accessToken}` } });
      const warnings = [];
      const read = ((await get('/accounts'))?.accounts ?? [])
        .map(a => {
          const currency = a.balance?.currency || a.account_currency || '';
          const kind = kindOf(a.account_type?.type);
          const name = a.account_name || 'Account';
          return {
            externalId: a.account_id,
            name,
            institution: a.institution_name || 'Finverse',
            kind,
            currency,
            amount: balanceAmount(kind, a.balance?.value, currency, name, warnings),
            asOf: ctx.now().toISOString(),
          };
        })
        .filter(a => /^[A-Z]{3}$/.test(a.currency));
      const accounts = withBalance(read, warnings);
      if (!accounts.length) {
        throw new ConnectorError('provider', 'Finverse returned no accounts yet. Try again in a few minutes.');
      }
      const byId = new Map(accounts.map(a => [a.externalId, a]));
      const transactions = collectRows('Finverse', warnings);
      const ids = [...byId.keys()];
      const pages = pagesFor(ctx, ids, PAGES);
      let more = false;
      for (let at = 0; at < pages; at++) {
        const page = await get(`/transactions?offset=${at * PAGE}&limit=${PAGE}`);
        for (const t of page?.transactions ?? []) {
          const account = byId.get(t.account_id);
          if (!account || (t.status && t.status !== 'POSTED')) continue;
          transactions.add(
            {
              id: t.transaction_id,
              accountExternalId: account.externalId,
              date: String(t.posted_date || t.transaction_date).slice(0, 10),
              amount: t.amount?.value,
              currency: t.amount?.currency || account.currency,
              description: t.description,
            },
            account.currency,
          );
        }
        more = page?.transactions?.length >= PAGE;
        if (!more) break;
      }
      if (more) warnings.push(cutShort('Finverse'));
      const rows = transactions.done();
      // It lists everything it has: what was read starts at the oldest row.
      const from = rows.map(row => row.date).sort()[0] ?? isoDay(ctx.now());
      const transactionCoverage = listed(ctx, { ids, from, pages, usual: PAGES, more });
      return {
        version: 1,
        fetchedAt: ctx.now().toISOString(),
        accounts,
        transactions: rows,
        ...(transactionCoverage.length ? { transactionCoverage } : {}),
        warnings,
      };
    });
  },
});
