// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// SimpleFIN Bridge: thousands of US and Canadian banks and cards for a small yearly fee, built for
// self-hosted apps. A one-time setup token is exchanged for a private access URL on first sync.
// Protocol: https://www.simplefin.org/protocol.html
import { balanceAmount, collectRows, daysAgo, kindOf, withBalance } from '../lib/bank.mjs';
import { memo } from '../lib/memo.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

function accessFrom(url) {
  const u = new URL(url);
  const auth = `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}`;
  u.username = '';
  u.password = '';
  return { base: u.toString().replace(/\/$/, ''), auth };
}

export default defineConnector({
  id: 'simplefin',
  version: 1,
  name: 'Banks via SimpleFIN',
  category: 'aggregator',
  description: 'Checking, savings, credit cards and loans from thousands of US and Canadian banks.',
  regions: ['United States', 'Canada'],
  website: 'https://beta-bridge.simplefin.org',
  docs: 'https://beta-bridge.simplefin.org/info/developers',
  provides: ['balances', 'transactions'],
  reach: { days: 90 },
  // Balances carry the day the bridge last read them from the bank, which can be days before a sync here.
  datedBalances: true,
  auth: {
    type: 'api-keys',
    steps: [
      'Create a SimpleFIN Bridge account (bridge.simplefin.org) and connect your banks there.',
      'Create a new app connection and copy its setup token. It works only once; Olvos exchanges it for a private access link.',
    ],
    fields: [{ name: 'setupToken', label: 'Setup token', type: 'textarea' }],
  },
  validate(input) {
    const token = String(input?.setupToken ?? '').trim();
    let url;
    try {
      url = new URL(Buffer.from(token, 'base64').toString('utf8'));
    } catch {
      throw new ConnectorError(
        'credentials',
        'That is not a SimpleFIN setup token. Copy the whole token from SimpleFIN Bridge.',
      );
    }
    if (url.protocol !== 'https:') throw new ConnectorError('credentials', 'That is not a SimpleFIN setup token.');
    return { setupToken: token };
  },
  async read(ctx) {
    return memo(ctx, 'simplefin', async () => {
      const http = createHttp({ provider: 'SimpleFIN', fetchImpl: ctx.fetch });
      let accessUrl = ctx.credentials.accessUrl;
      if (!accessUrl) {
        const claimUrl = Buffer.from(ctx.credentials.setupToken, 'base64').toString('utf8');
        accessUrl = String(await http.text(claimUrl, { method: 'POST' })).trim();
        if (!/^https:\/\//.test(accessUrl)) {
          throw new ConnectorError(
            'credentials',
            'SimpleFIN did not accept the setup token (it can only be used once). Create a new one.',
          );
        }
        await ctx.updateCredentials?.({ ...ctx.credentials, accessUrl });
      }
      const { base, auth } = accessFrom(accessUrl);
      const since = Math.floor(
        (ctx.previous?.syncedAt
          ? daysAgo({ now: () => new Date(ctx.previous.syncedAt) }, 7)
          : daysAgo(ctx, 90)
        ).getTime() / 1000,
      );
      const data = await http.json(`${base}/accounts`, {
        query: { 'start-date': since },
        headers: { Authorization: auth },
      });
      // The bridge writes its errors for the reader, but they can carry anything, so only that there are some is said.
      const troubled = [data.errors, data.errlist].some(list => list?.length > 0);
      const warnings = troubled
        ? ['SimpleFIN reports a problem, so some data may be missing or old. Open SimpleFIN Bridge to see it.']
        : [];
      const accounts = [];
      const transactions = collectRows('SimpleFIN', warnings);
      for (const a of data.accounts || []) {
        if (!/^[A-Z]{3}$/.test(a.currency)) continue; // non-currency balances (points, crypto URLs)
        const name = `${a.org?.name ? `${a.org.name} ` : ''}${a.name}`.slice(0, 100);
        // SimpleFIN doesn't say what an account is. What it was first taken for stays: a balance crossing zero doesn't
        // turn a card into a bank account.
        const kind =
          ctx.previous?.kinds?.[String(a.id)] ?? (Number(a.balance) < 0 || kindOf(a.name) === 'Debt' ? 'Debt' : 'Cash');
        const account = {
          externalId: String(a.id),
          name,
          institution: a.org?.name || 'SimpleFIN',
          kind,
          currency: a.currency,
          amount: balanceAmount(kind, a.balance, a.currency, name, warnings, { owed: 'negative' }),
          asOf: new Date(Number(a['balance-date']) * 1000 || ctx.now().getTime()).toISOString(),
        };
        if (!withBalance([account], warnings).length) continue;
        accounts.push(account);
        for (const t of a.transactions || []) {
          if (t.pending) continue;
          transactions.add({
            id: t.id,
            accountExternalId: account.externalId,
            date: new Date(Number(t.posted) * 1000).toISOString().slice(0, 10),
            amount: t.amount,
            currency: a.currency,
            description: t.description || t.payee,
            counterparty: t.payee,
          });
        }
      }
      if (!accounts.length) {
        throw new ConnectorError(
          'provider',
          'SimpleFIN returned no accounts. Connect banks in SimpleFIN Bridge first.',
        );
      }
      return { version: 1, fetchedAt: ctx.now().toISOString(), accounts, transactions: transactions.done(), warnings };
    });
  },
});
