// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fake Enable Banking API for the connector conformance suite. It verifies the application
// JWT signature like the real API would, and answers with synthetic accounts and transactions.
import { createVerify, generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const fields = {
  appId: '11111111-2222-3333-4444-555555555555',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  bank: 'Velmark Bank',
  country: 'fi',
};
export const callbackQuery = { code: 'synthetic-code', state: 'state-123' };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function verified(headers) {
  const token = String(headers.Authorization || '').replace(/^Bearer /, '');
  const [header, payload, signature] = token.split('.');
  if (!signature) return false;
  const h = JSON.parse(Buffer.from(header, 'base64url'));
  const p = JSON.parse(Buffer.from(payload, 'base64url'));
  const ok = createVerify('RSA-SHA256')
    .update(`${header}.${payload}`)
    .verify(publicKey, Buffer.from(signature, 'base64url'));
  return (
    ok && h.kid === fields.appId && h.alg === 'RS256' && p.aud === 'api.enablebanking.com' && p.exp - p.iat <= 86400
  );
}

export const calls = [];
export const behaviour = { rateLimited: false, cardFails: false };
export const app = { environment: 'PRODUCTION', redirect_urls: ['http://127.0.0.1:5173/api/sources/callback'] };
export async function fetch(url, options = {}) {
  const u = new URL(url);
  calls.push({
    path: u.pathname,
    query: Object.fromEntries(u.searchParams),
    body: options.body ? JSON.parse(options.body) : null,
  });
  if (u.hostname === 'api.ipify.org') return json({ ip: '203.0.113.7' });
  if (!verified(options.headers || {})) return json({ message: 'Unauthorized' }, 401);
  if (u.pathname === '/application') return json({ name: 'Olvos test', ...app });
  if (u.pathname === '/aspsps') {
    return json({
      aspsps: [
        { name: 'Velmark Bank', country: 'FI', required_psu_headers: ['Psu-Ip-Address', 'Psu-User-Agent'] },
        { name: 'Other Bank', country: 'FI' },
      ],
    });
  }
  calls.at(-1).headers = options.headers;
  if (u.pathname.startsWith('/accounts/') && behaviour.rateLimited && !options.headers?.['Psu-Ip-Address']) {
    return json({ code: 429, error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'limit' }, 429);
  }
  if (u.pathname === '/accounts/acc-card/balances' && behaviour.cardFails) {
    return json({ code: 400, error: 'WRONG_REQUEST_PARAMETERS', message: 'x' }, 400);
  }
  if (u.pathname === '/auth') {
    const body = JSON.parse(options.body);
    if (!app.redirect_urls.includes(body.redirect_url)) {
      return json({ code: 400, message: 'Redirect URI not allowed', error: 'REDIRECT_URI_NOT_ALLOWED' }, 400);
    }
  }
  if (u.pathname === '/auth') {
    return json({ url: 'https://auth.enablebanking.com/ais/start?sessionid=abc', authorization_id: 'abc' });
  }
  if (u.pathname === '/sessions') {
    return json({
      session_id: 'session-1',
      access: { valid_until: '2027-04-26T12:00:00Z' },
      accounts: [
        {
          uid: 'acc-checking',
          name: 'Everyday',
          currency: 'EUR',
          cash_account_type: 'CACC',
          account_id: { iban: 'XX00TEST00000000012345' },
        },
        { uid: 'acc-card', name: 'Visa', currency: 'EUR', cash_account_type: 'CARD' },
      ],
    });
  }
  if (u.pathname === '/accounts/acc-checking/balances') {
    return json({
      balances: [
        {
          name: 'Booked',
          balance_type: 'CLBD',
          balance_amount: { amount: '1200.00', currency: 'EUR' },
          reference_date: '2026-10-27',
        },
        {
          name: 'Available',
          balance_type: 'ITAV',
          balance_amount: { amount: '1180.00', currency: 'EUR' },
          reference_date: '2026-10-28',
        },
      ],
    });
  }
  if (u.pathname === '/accounts/acc-card/balances') {
    return json({
      balances: [{ name: 'Card', balance_type: 'CLBD', balance_amount: { amount: '-240.00', currency: 'EUR' } }],
    });
  }
  if (u.pathname === '/accounts/acc-checking/transactions') {
    if (!u.searchParams.get('continuation_key')) {
      return json({
        continuation_key: 'page-2',
        transactions: [
          {
            entry_reference: 'tx-1',
            transaction_amount: { amount: '2500.00', currency: 'EUR' },
            credit_debit_indicator: 'CRDT',
            status: 'BOOK',
            booking_date: '2026-10-01',
            remittance_information: ['SALARY OCTOBER'],
            debtor: { name: 'Employer SA' },
          },
          {
            entry_reference: 'tx-2',
            transaction_amount: { amount: '40.00', currency: 'EUR' },
            credit_debit_indicator: 'DBIT',
            status: 'BOOK',
            booking_date: '2026-10-03',
            remittance_information: [],
            creditor: { name: 'Corner Supermarket' },
          },
          {
            entry_reference: 'tx-pending',
            transaction_amount: { amount: '9.99', currency: 'EUR' },
            credit_debit_indicator: 'DBIT',
            status: 'PDNG',
            booking_date: '2026-10-28',
          },
        ],
      });
    }
    return json({
      transactions: [
        {
          entry_reference: 'tx-3',
          transaction_amount: { amount: '800.00', currency: 'EUR' },
          credit_debit_indicator: 'DBIT',
          status: 'BOOK',
          booking_date: '2026-10-05',
          remittance_information: ['RENT'],
        },
      ],
    });
  }
  if (u.pathname === '/accounts/acc-card/transactions') {
    return json({
      transactions: [
        {
          transaction_amount: { amount: '0.50', currency: 'EUR' },
          credit_debit_indicator: 'DBIT',
          status: 'BOOK',
          booking_date: '2026-10-11',
          remittance_information: ['COM IRIS'],
        },
        {
          transaction_amount: { amount: '0.50', currency: 'EUR' },
          credit_debit_indicator: 'DBIT',
          status: 'BOOK',
          booking_date: '2026-10-11',
          remittance_information: ['COM IRIS'],
        },
        {
          transaction_id: 'card-1',
          transaction_amount: { amount: '20.00', currency: 'EUR' },
          credit_debit_indicator: 'DBIT',
          status: 'BOOK',
          booking_date: '2026-10-10',
          remittance_information: ['NORVIK STREAM'],
        },
        {
          transaction_id: 'card-2',
          transaction_amount: { amount: '300.00', currency: 'EUR' },
          credit_debit_indicator: 'CRDT',
          status: 'BOOK',
          booking_date: '2026-10-20',
          remittance_information: ['CARD PAYMENT'],
        },
      ],
    });
  }
  return json({ message: 'Not found' }, 404);
}
/** Why a card in credit can't be told apart. */
export const creditSignUnknown =
  'Each bank picks its own sign; a positive card balance is kept as owed, with a warning.';
