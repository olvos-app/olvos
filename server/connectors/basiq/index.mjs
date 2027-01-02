// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Basiq: Australian banks via the Consumer Data Right. You use your own Basiq API key and give consent
// in Basiq's hosted consent page.
// Docs: https://api.basiq.io/docs/consent-ui
import { countryCode } from '../../../shared/cashflow/place.mjs';
import { balanceOf, collectRows, cutShort, kindOf, listed, pagesFor, startDay, withBalance } from '../lib/bank.mjs';
import { memo } from '../lib/memo.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

const API = 'https://au-api.basiq.io';
const REACH_DAYS = 365;
const PAGES = 20; // of 500 rows

/** A `next` link from Basiq as a path on Basiq's own address, or null when it points anywhere else. */
function basiqPath(link) {
  if (!link) return null;
  try {
    const url = new URL(link, API);
    return url.origin === new URL(API).origin ? `${url.pathname}${url.search}` : null;
  } catch {
    return null;
  }
}

function client(ctx) {
  const http = createHttp({ provider: 'Basiq', fetchImpl: ctx.fetch });
  const token = async (scope, userId) => {
    const form = new URLSearchParams({ scope, ...(userId ? { userId } : {}) }).toString();
    const data = await http.json(`${API}/token`, {
      method: 'POST',
      form,
      headers: { Authorization: `Basic ${ctx.credentials.apiKey}`, 'basiq-version': '3.0' },
    });
    if (!data?.access_token) throw new ConnectorError('authentication', 'Basiq did not accept the API key.');
    return data.access_token;
  };
  let server; // one server token per sync
  const call = async (path, options = {}) => {
    server ??= token('SERVER_ACCESS');
    // Always Basiq's own address: the token is never sent anywhere a response names.
    if (!path.startsWith('/')) throw new ConnectorError('provider', 'Basiq answered with an unexpected link.');
    return http.json(API + path, {
      ...options,
      headers: { Authorization: `Bearer ${await server}`, 'basiq-version': '3.0' },
    });
  };
  return { token, call };
}

export default defineConnector({
  id: 'basiq',
  version: 1,
  name: 'Banks via Basiq',
  category: 'aggregator',
  description: 'Australian bank accounts, credit cards and loans through the Consumer Data Right (CDR).',
  regions: ['Australia'],
  website: 'https://basiq.io',
  docs: 'https://api.basiq.io/docs/quickstart-part-1',
  provides: ['balances', 'transactions'],
  reach: { days: REACH_DAYS },
  auth: {
    type: 'redirect',
    steps: [
      'Create a Basiq account (dashboard.basiq.io), create an application and copy its API key.',
      'In the application settings, set the consent redirect URL to: {redirectUrl}',
      'Continue: you’ll give consent on Basiq’s secure page and sign in to your bank.',
    ],
    fields: [
      { name: 'apiKey', label: 'API key', type: 'secret' },
      { name: 'email', label: 'Your email (for Basiq’s user record)', type: 'text' },
    ],
  },
  validate(input) {
    const apiKey = String(input?.apiKey ?? '').trim();
    const email = String(input?.email ?? '').trim();
    if (apiKey.length < 20) throw new ConnectorError('credentials', 'Enter the Basiq API key.');
    if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new ConnectorError('credentials', 'Enter your email address.');
    }
    return { apiKey, email };
  },
  async authorize(ctx) {
    const { token, call } = client(ctx);
    const user = ctx.credentials.userId
      ? { id: ctx.credentials.userId }
      : await call('/users', { method: 'POST', body: { email: ctx.credentials.email } });
    if (!user?.id) throw new ConnectorError('invalid_response', 'Basiq did not create a user.');
    const clientToken = await token('CLIENT_ACCESS', user.id);
    return {
      url: `https://consent.basiq.io/home?token=${encodeURIComponent(clientToken)}&action=connect&state=${encodeURIComponent(ctx.state)}`,
      pending: { userId: user.id },
    };
  },
  async complete(ctx, query) {
    if (query.error) throw new ConnectorError('authorization', 'Consent was not completed.');
    return { credentials: { ...ctx.credentials, userId: ctx.pending?.userId || ctx.credentials.userId } };
  },
  async read(ctx) {
    return memo(ctx, 'basiq', async () => {
      const { call } = client(ctx);
      const userId = ctx.credentials.userId;
      const warnings = [];
      const read = ((await call(`/users/${userId}/accounts`))?.data ?? []).map(a => {
        const kind = kindOf(a.class?.type);
        const name = `${a.name}${a.accountNo ? ` ••${String(a.accountNo).slice(-4)}` : ''}`;
        return {
          externalId: a.id,
          name,
          institution: a.institution?.shortName || 'Basiq',
          kind,
          currency: a.currency || 'AUD',
          // Documented for a credit card alone: zero, or minus what was spent.
          ...balanceOf(kind, a.balance, a.currency || 'AUD', name, warnings, {
            owed: /credit/i.test(a.class?.type) ? 'negative' : 'either',
          }),
          asOf: ctx.now().toISOString(),
        };
      });
      const accounts = withBalance(read, warnings);
      if (!accounts.length) {
        throw new ConnectorError(
          'provider',
          'Basiq returned no accounts yet. If you just gave consent, try again in a few minutes.',
        );
      }
      const byId = new Map(accounts.map(a => [a.externalId, a]));
      const ids = [...byId.keys()];
      const from = startDay(ctx, ids, ctx.previous?.syncedAt, REACH_DAYS);
      const pages = pagesFor(ctx, ids, PAGES);
      const transactions = collectRows('Basiq', warnings);
      let next = `/users/${userId}/transactions?filter=transaction.postDate.gteq('${from}')&limit=500`;
      for (let page = 0; page < pages && next; page++) {
        const data = await call(next);
        for (const t of data?.data ?? []) {
          const account = byId.get(t.account);
          if (!account || t.status !== 'posted') continue;
          transactions.add({
            id: t.id,
            accountExternalId: account.externalId,
            date: String(t.postDate).slice(0, 10),
            amount: t.amount,
            currency: account.currency,
            description: t.description,
            category: t.subClass?.title,
            // Where money was spent at a named merchant, as Basiq's enrichment says: never a person's address.
            place:
              t.direction === 'debit' && t.class === 'payment' && t.enrich?.merchant && t.enrich?.location
                ? {
                    country: countryCode(t.enrich.location.country),
                    city: t.enrich.location.suburb,
                    lat: t.enrich.location.geometry?.lat,
                    lon: t.enrich.location.geometry?.lng,
                  }
                : null,
          });
        }
        next = basiqPath(data?.links?.next);
        if (data?.links?.next && !next) {
          warnings.push(
            'Basiq sent a page link to another address, which Olvos does not follow: some transactions may be missing.',
          );
        }
      }
      if (next) warnings.push(cutShort('Basiq'));
      const transactionCoverage = listed(ctx, { ids, from, pages, usual: PAGES, more: Boolean(next) });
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
