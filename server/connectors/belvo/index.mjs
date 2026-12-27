// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Belvo: banks in Mexico, Brazil (Open Finance) and Colombia. You use your own Belvo keys and connect
// your bank in Belvo's hosted widget.
// Docs: https://developers.belvo.com/docs/hosted-widget-ofda
import { balanceAmount, collectRows, cutShort, kindOf, listed, pagesFor, startDay, withBalance } from '../lib/bank.mjs';
import { memo } from '../lib/memo.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

const HOSTS = { production: 'https://api.belvo.com', sandbox: 'https://sandbox.belvo.com' };

const REACH_DAYS = 90;
const PAGES = 10; // of 1,000 rows

function client(ctx) {
  const http = createHttp({ provider: 'Belvo', fetchImpl: ctx.fetch });
  const host = HOSTS[ctx.credentials.environment] || HOSTS.production;
  const auth = `Basic ${Buffer.from(`${ctx.credentials.secretId}:${ctx.credentials.secretPassword}`).toString('base64')}`;
  return {
    host,
    call: (path, options = {}) => http.json(host + path, { ...options, headers: { Authorization: auth } }),
    http,
  };
}

export default defineConnector({
  id: 'belvo',
  version: 1,
  name: 'Banks via Belvo',
  category: 'aggregator',
  description: 'Bank accounts and cards in Mexico, Brazil and Colombia.',
  regions: ['Latin America'],
  website: 'https://belvo.com',
  docs: 'https://developers.belvo.com/docs/get-your-belvo-api-keys',
  provides: ['balances', 'transactions'],
  reach: { days: REACH_DAYS },
  auth: {
    type: 'redirect',
    steps: [
      'Create a Belvo account (dashboard.belvo.com) and generate Production API keys (secret ID and password).',
      'Continue: you’ll connect your bank in Belvo’s secure widget.',
    ],
    fields: [
      { name: 'secretId', label: 'Secret ID', type: 'text' },
      { name: 'secretPassword', label: 'Secret password', type: 'secret' },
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
    const secretId = String(input?.secretId ?? '').trim();
    const secretPassword = String(input?.secretPassword ?? '').trim();
    const environment = String(input?.environment || 'production').toLowerCase();
    if (!secretId || secretPassword.length < 12) {
      throw new ConnectorError('credentials', 'Enter your Belvo secret ID and password.');
    }
    if (!HOSTS[environment]) throw new ConnectorError('credentials', 'Environment is production or sandbox.');
    return { secretId, secretPassword, environment };
  },
  async authorize(ctx) {
    const { call } = client(ctx);
    const back = suffix => `${ctx.redirectUrl}?state=${encodeURIComponent(ctx.state)}${suffix}`;
    const token = await call('/api/token/', {
      method: 'POST',
      body: {
        id: ctx.credentials.secretId,
        password: ctx.credentials.secretPassword,
        scopes: 'read_institutions,write_links',
        widget: { callback_urls: { success: back(''), exit: back('&error=exit'), event: back('&error=event') } },
      },
    });
    if (!token?.access) throw new ConnectorError('invalid_response', 'Belvo did not return a widget token.');
    return { url: `https://widget.belvo.io/?access_token=${encodeURIComponent(token.access)}&locale=en`, pending: {} };
  },
  async complete(ctx, query) {
    if (query.error || !query.link) throw new ConnectorError('authorization', 'The bank connection was not completed.');
    return {
      credentials: { ...ctx.credentials, links: [...new Set([...(ctx.credentials.links || []), String(query.link)])] },
    };
  },
  async read(ctx) {
    return memo(ctx, 'belvo', async () => {
      const { call, host } = client(ctx);
      const warnings = [];
      const accounts = [];
      const transactions = collectRows('Belvo', warnings);
      const transactionCoverage = [];
      // A list page by page: Belvo gives the address of the next one, read only on Belvo's own host.
      const list = async (path, query, pages) => {
        const rows = [];
        let answer = await call(path, { query });
        for (let page = 1; ; page++) {
          if (!Array.isArray(answer?.results)) {
            throw new ConnectorError('invalid_response', 'Belvo returned data Olvos could not read.');
          }
          rows.push(...answer.results);
          if (!answer.next) return { rows, more: false };
          const next = new URL(answer.next, host);
          if (page >= pages || next.origin !== new URL(host).origin) return { rows, more: true };
          answer = await call(next.pathname + next.search);
        }
      };
      for (const link of ctx.credentials.links || []) {
        const read = await list('/api/accounts/', { link, page_size: 100 }, 5);
        if (read.more) warnings.push('Belvo has more accounts than one sync reads: some are missing.');
        const own = withBalance(
          read.rows.map(a => {
            const kind = kindOf(a.category);
            const name = `${a.name}${a.number ? ` ••${String(a.number).slice(-4)}` : ''}`;
            const amount = balanceAmount(kind, a.balance?.current ?? a.balance?.available, a.currency, name, warnings, {
              // Documented for a card: what was spent, so a negative figure is in credit.
              owed: a.category === 'CREDIT_CARD' ? 'positive' : 'either',
            });
            return {
              externalId: a.id,
              name,
              institution: a.institution?.name || 'Belvo',
              kind,
              currency: a.currency,
              amount,
              asOf: ctx.now().toISOString(),
            };
          }),
          warnings,
        );
        accounts.push(...own);
        const currencyOf = new Map(own.map(a => [a.externalId, a.currency]));
        const ids = [...currencyOf.keys()];
        const from = startDay(ctx, ids, ctx.previous?.syncedAt, REACH_DAYS);
        const pages = pagesFor(ctx, ids, PAGES);
        const { rows, more } = await list(
          '/api/transactions/',
          { link, value_date__gte: from, page_size: 1000 },
          pages,
        );
        for (const t of rows) {
          if ((t.status && t.status !== 'PROCESSED') || !currencyOf.has(t.account?.id)) continue;
          transactions.add(
            {
              id: t.id,
              accountExternalId: t.account.id,
              date: t.value_date,
              amount: (t.type === 'OUTFLOW' ? -1 : 1) * Math.abs(Number(t.amount)),
              currency: t.currency,
              description: t.description || t.merchant?.name,
              category: t.category,
              counterparty: t.merchant?.name,
            },
            currencyOf.get(t.account.id),
          );
        }
        if (more) warnings.push(cutShort('Belvo'));
        transactionCoverage.push(...listed(ctx, { ids, from, pages, usual: PAGES, more }));
      }
      if (!accounts.length) {
        throw new ConnectorError(
          'provider',
          'Belvo returned no accounts for the connected bank yet. Try again in a few minutes.',
        );
      }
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
