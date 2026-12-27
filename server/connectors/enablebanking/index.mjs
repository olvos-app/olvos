// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Enable Banking: PSD2 aggregator for European banks, via the self-hoster's own free "restricted" application.
// Sign-in happens at the bank; Olvos never sees bank passwords. API: https://enablebanking.com/docs/api/reference
import { createHash, createPrivateKey, createSign } from 'node:crypto';
import { isIP } from 'node:net';

import { cleanPlace } from '../../../shared/cashflow/place.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { readText } from '../../lib/http.mjs';
import { publicAddress } from '../../lib/netguard.mjs';
import { syncedAtOf, unreadDays, unreadOf } from '../lib/bank.mjs';
import { absAmount, ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';

const API = 'https://api.enablebanking.com';
const CONSENT_DAYS = 180;
// Booked balances first, as every figure counts booked transactions only: a pending hold on an available balance
// would otherwise read as money lost. Available ones only when the bank sends nothing booked.
const BALANCE_PREFERENCE = [
  'ITBD',
  'CLBD',
  'OPBD',
  // Expected: booked plus what is still pending, so after every booked one.
  'XPCD',
  'ITAV',
  'CLAV',
  'OPAV',
  'PRCD',
  'VALU',
  'OTHR',
  'INFO',
  'FWAV',
];
const FIRST_SYNC_DAYS = 730;
const OVERLAP_DAYS = 7;
const MAX_PAGES = 50;
// As far as that grows when a sync ends where the last one did: many pages for few days.
const MOST_PAGES = 400;

const base64url = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

/** Public display metadata, derived locally without an account read. */
export function bankLogo({ country, bank }) {
  return `https://enablebanking.com/brands/${encodeURIComponent(String(country).toUpperCase())}/${encodeURIComponent(bank)}/`;
}

/** RS256 JWT identifying the application (not the user); valid for at most 24 h, issued for 1 h. */
export function applicationToken({ appId, privateKey }, now = new Date()) {
  const iat = Math.floor(now.getTime() / 1000);
  const unsigned = `${base64url({ typ: 'JWT', alg: 'RS256', kid: appId })}.${base64url({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(createPrivateKey(privateKey)).toString('base64url');
  return `${unsigned}.${signature}`;
}

// Enable Banking's documented error codes, turned into steps the user can take.
function explain(status, body) {
  const code = body?.error;
  if (code === 'REDIRECT_URI_NOT_ALLOWED') {
    return [
      'setup',
      'Enable Banking rejected the redirect URL. In the Control Panel, add the redirect URL shown in step 3 to your application exactly as written.',
    ];
  }
  if (code === 'WRONG_ASPSP_PROVIDED') {
    return [
      'setup',
      'Enable Banking does not offer this bank for your application. Check the bank name and country, and that the application is a Production one.',
    ];
  }
  if (code === 'EXPIRED_SESSION' || code === 'REVOKED_SESSION' || code === 'CLOSED_SESSION') {
    return ['consent_expired', 'Your bank access has expired or was revoked. Reconnect to approve access again.'];
  }
  if (code === 'ASPSP_RATE_LIMIT_EXCEEDED') {
    return [
      'rate_limit',
      'Your bank’s daily limit of reads for this account is used up (about 4 per day under PSD2). Try again in a few hours; it resets daily.',
    ];
  }
  if (code === 'PSU_HEADER_NOT_PROVIDED') {
    return [
      'provider',
      'Your bank requires details about your browser session that Olvos could not provide. Try syncing again from the Sources page.',
    ];
  }
  if (status === 401) {
    return [
      'authentication',
      'Enable Banking rejected the application ID or private key. Check that they belong to the same application.',
    ];
  }
  // Enable Banking error codes are short machine tokens (e.g. WRONG_TRANSACTIONS_PERIOD) and safe to show.
  if (typeof code === 'string' && /^[A-Z_]{3,60}$/.test(code)) {
    return ['provider', `Your bank refused the request (${code}).`];
  }
  return null;
}

// PSU headers mark a user-present read, exempt from the "4 background reads a day" limit; send all or none.
let publicIp = { value: null, at: 0 };
async function psuHeaders(ctx, call) {
  if (!ctx.psu) return {};
  let required = ctx.credentials.requiredPsuHeaders;
  if (!required) {
    // Not recorded for this connection: ask Enable Banking (not the bank, so no read limit).
    const listed =
      (await call('/aspsps', { query: { country: ctx.credentials.country } }).catch(() => null))?.aspsps || [];
    required =
      listed.find(b => b.name.toLowerCase() === ctx.credentials.bank.toLowerCase())?.required_psu_headers || [];
  }
  const headers = {};
  if (ctx.psu.userAgent) headers['Psu-User-Agent'] = String(ctx.psu.userAgent).slice(0, 300);
  if (ctx.psu.acceptLanguage) headers['Psu-Accept-language'] = String(ctx.psu.acceptLanguage).slice(0, 100);
  const seen = String(ctx.psu.ip ?? '').replace(/^::ffff:(?=[\d.]+$)/i, '');
  let ip = publicAddress(seen) ? seen : null;
  // Banks recognise a present user mainly by IP; Olvos runs locally, so look up the public address.
  if (!ip) {
    if (!publicIp.value || Date.now() - publicIp.at > 3_600_000) {
      try {
        const response = await ctx.fetch('https://api.ipify.org?format=json', {
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        const { ip: found } = JSON.parse(await readText(response, 1000));
        publicIp = { value: isIP(found) ? found : null, at: Date.now() };
      } catch {
        publicIp = { value: null, at: 0 };
      }
    }
    ip = publicIp.value;
  }
  if (ip) headers['Psu-Ip-Address'] = ip;
  const missing = required.filter(h => !Object.keys(headers).some(k => k.toLowerCase() === h.toLowerCase()));
  return missing.length ? {} : headers;
}

function client(ctx) {
  const http = createHttp({ provider: 'Enable Banking', fetchImpl: ctx.fetch, explain });
  const auth = () => ({ Authorization: `Bearer ${applicationToken(ctx.credentials, ctx.now())}` });
  const call = async (path, options = {}) => {
    try {
      return await http.json(API + path, { ...options, headers: { ...auth(), ...(options.headers || {}) } });
    } catch (error) {
      // An expired or revoked bank consent surfaces as 401/403 on account endpoints.
      if (path.startsWith('/accounts') && ['authentication', 'permission'].includes(error.code)) {
        throw new ConnectorError(
          'consent_expired',
          'Your bank access has expired or was revoked. Reconnect to approve access again.',
        );
      }
      throw error;
    }
  };
  return call;
}

const days = (date, n) => new Date(date.getTime() + n * DAY);
const isoDay = date => date.toISOString().slice(0, 10);

function accountKind(account) {
  if (account.cash_account_type === 'CARD') return 'Debt';
  if (account.cash_account_type === 'LOAN') return 'Debt';
  return 'Cash';
}

/** A card or a loan as the bank says (both are owed); nothing for other kinds. */
function accountType(account) {
  if (account.cash_account_type === 'CARD') return 'credit_card';
  if (account.cash_account_type === 'LOAN') return 'loan';
  return undefined;
}

function accountName(account) {
  const iban = account.account_id?.iban;
  const tail = iban ? ` ••${iban.slice(-4)}` : '';
  return (
    (account.name || account.product || (account.cash_account_type === 'CARD' ? 'Card' : 'Account')).slice(0, 100) +
    tail
  );
}

/** What a balance type counts: booked movements only, or also what's held, or something else. */
export const balanceBasis = type =>
  ['ITBD', 'CLBD', 'OPBD'].includes(type)
    ? 'booked'
    : ['ITAV', 'CLAV', 'OPAV', 'FWAV'].includes(type)
      ? 'available'
      : 'other';

/** Finds a re-approved account again: by the bank’s own fingerprint, else by name, currency and kind only it has. */
function lastingId(account, hash, before) {
  const fingerprint = before.find(b => hash && b.hash === hash);
  if (fingerprint) return fingerprint.id ?? fingerprint.uid;
  const alike = before.filter(
    b => !b.hash && b.name === account.name && b.currency === account.currency && b.kind === account.kind,
  );
  if (alike.length === 1) return alike[0].id ?? alike[0].uid;
  return hash ? `eb:${createHash('sha256').update(hash).digest('hex').slice(0, 40)}` : account.uid;
}

export function pickBalance(balances) {
  return [...(balances || [])].sort((a, b) => {
    const ra = BALANCE_PREFERENCE.indexOf(a.balance_type);
    const rb = BALANCE_PREFERENCE.indexOf(b.balance_type);
    return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
  })[0];
}

/** What a bank row is called when its bank says nothing about it. */
export const UNNAMED = 'Bank transaction';

export function toTransaction(t, account) {
  const currency = t.transaction_amount?.currency;
  if (currency !== account.currency || !['DBIT', 'CRDT'].includes(t.credit_debit_indicator)) return null;
  const date = t.booking_date || t.value_date || t.transaction_date;
  if (!date) return null;
  const magnitude = absAmount(toAmount(t.transaction_amount.amount, currency));
  if (Number(magnitude) === 0) return null;
  const amount = (t.credit_debit_indicator === 'DBIT' ? '-' : '') + magnitude;
  const counterparty = (t.credit_debit_indicator === 'DBIT' ? t.creditor?.name : t.debtor?.name) || null;
  // A card payment's payee is a merchant, and its address roughly where the card was used. A transfer's payee may be
  // a person: their address is never kept.
  const card =
    /^\d{4}$/.test(String(t.merchant_category_code ?? '')) ||
    /^PMNT-CCRD/i.test([t.bank_transaction_code?.code, t.bank_transaction_code?.sub_code].filter(Boolean).join('-'));
  const address = t.credit_debit_indicator === 'DBIT' && card ? t.creditor?.postal_address : null;
  const place = address ? cleanPlace({ country: address.country, city: address.town_name }) : null;
  const remittance = (t.remittance_information || []).join(' ').replace(/\s+/g, ' ').trim();
  // Some banks send card purchases with no remittance or payer: the bank's own note comes last before generic text.
  const note = typeof t.note === 'string' ? t.note.replace(/\s+/g, ' ').trim() : '';
  const description = (remittance || counterparty || t.bank_transaction_code?.description || note || UNNAMED).slice(
    0,
    300,
  );
  // Content identity uses the name from before the note, so a row first kept as "Bank transaction" isn't duplicated.
  const identity = (remittance || counterparty || t.bank_transaction_code?.description || UNNAMED).slice(0, 300);
  // ISO 20022 bank transaction code, for categorising rows with no payee or merchant code.
  const bankCode = [t.bank_transaction_code?.code, t.bank_transaction_code?.sub_code]
    .filter(part => typeof part === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(part))
    .join('-')
    .toUpperCase();
  // Some banks send no transaction IDs: identify by content. readTransactions() numbers identical
  // same-day rows (#1, #2, …) so two equal charges are both kept.
  const externalId =
    t.entry_reference ||
    t.transaction_id ||
    `content:${createHash('sha256')
      .update(JSON.stringify([date, amount, identity, t.reference_number || '']))
      .digest('hex')
      .slice(0, 40)}`;
  return {
    externalId: String(externalId).slice(0, 160),
    accountExternalId: account.externalId,
    date,
    dateBasis: t.booking_date ? 'booking' : 'reported',
    amount,
    currency,
    description,
    ...(counterparty ? { counterparty: counterparty.slice(0, 120) } : {}),
    // Card merchant category code (ISO 18245), when the bank sends it: the most reliable category signal.
    ...(/^\d{4}$/.test(String(t.merchant_category_code ?? '')) ? { mcc: String(t.merchant_category_code) } : {}),
    ...(bankCode ? { bankCode } : {}),
    // Where a card was used, when the bank sends the merchant's address (country and town only).
    ...(place ? { place } : {}),
    // Field names only, never contents: shows where a bank puts what a row was when it sends no description.
    ...(description === UNNAMED ? { bankFields: filledFields(t) } : {}),
  };
}

/** The fields that could name a row, by the names they have in the bank's answer: those it filled in. */
const NAMING_FIELDS = [
  'remittance_information',
  'note',
  'creditor.name',
  'debtor.name',
  'creditor_account',
  'debtor_account',
  'creditor_agent',
  'debtor_agent',
  'reference_number',
  'entry_reference',
  'merchant_category_code',
  'bank_transaction_code.description',
  'bank_transaction_code.code',
  'bank_transaction_code.sub_code',
  'exchange_rate',
];
function filledFields(t) {
  const present = value =>
    value !== null &&
    value !== undefined &&
    value !== '' &&
    !(Array.isArray(value) && !value.length) &&
    !(typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length);
  return NAMING_FIELDS.filter(path => present(path.split('.').reduce((value, key) => value?.[key], t)));
}

/**
 * Numbers content IDs before the pending mark: two equal charges without IDs stay two charges, pending or booked. Booked
 * ones are counted by themselves, so one keeps its number when the pending one beside it books or goes away.
 */
export function markRow(row, pending, seen) {
  if (row.externalId.startsWith('content:')) {
    const counted = pending ? `pending:${row.externalId}` : row.externalId;
    const n = (seen.get(counted) || 0) + 1;
    seen.set(counted, n);
    row.externalId = `${row.externalId}#${n}`;
  }
  if (pending) {
    row.pending = true;
    row.externalId = `pending:${row.externalId}`.slice(0, 160);
  }
}

// How many single transactions one account's sync may ask the bank about.
const MOST_LOOKUPS = 20;
/** Whether the bank sent nothing that names the row: no text of its own and no party on the other side. */
const nameless = t =>
  !(t.remittance_information || []).join('').trim() &&
  !(t.credit_debit_indicator === 'DBIT' ? t.creditor?.name : t.debtor?.name);
/** From a transaction's details, only the fields that name it. */
const namingFields = more => ({
  ...(more.creditor ? { creditor: more.creditor } : {}),
  ...(more.debtor ? { debtor: more.debtor } : {}),
  ...(Array.isArray(more.remittance_information) ? { remittance_information: more.remittance_information } : {}),
  ...(more.merchant_category_code ? { merchant_category_code: more.merchant_category_code } : {}),
});

/** How many days a { from, to } stretch holds. */
const spanOf = ({ from, to }) => (Date.parse(to) - Date.parse(from)) / DAY;

async function readTransactions(call, headers, a, account, ctx, transactions, warnings) {
  let lookups = 0;
  let empty = 0;
  // Told to the bank as a person's own request: only then, with the address the bank asks for among the headers.
  const asked = Boolean(ctx.psu && headers && headers['Psu-Ip-Address']);
  const syncedAt = syncedAtOf(ctx, account.externalId);
  const since = syncedAt ? days(new Date(syncedAt), -OVERLAP_DAYS) : days(ctx.now(), -FIRST_SYNC_DAYS);
  // One sync reads this many pages of an account; what is left is read by the next ones.
  const left = syncedAt ? unreadOf(ctx, account.externalId) : null;
  const budget = left?.pages ?? MAX_PAGES;
  let pagesLeft = budget;
  const kept = new Set();
  const read = async (from, end = isoDay(ctx.now())) => {
    let key = null;
    let complete = true;
    let unread = null;
    const pages = [];
    const keys = new Set();
    const start = transactions.length;
    const coverage = () => ({
      accountExternalId: account.externalId,
      from: isoDay(from),
      to: end,
      status: complete ? 'complete' : 'partial',
      dateBasis: 'booking',
      pendingCount: transactions.slice(start).filter(t => t.pending).length,
      ...(unread ? { unread } : {}),
    });
    const seen = new Map();
    for (;;) {
      pagesLeft--;
      const data = await call(`/accounts/${encodeURIComponent(a.uid)}/transactions`, {
        headers,
        query: { date_from: isoDay(from), date_to: end, continuation_key: key },
      });
      if (!Array.isArray(data?.transactions)) complete = false;
      const booked = [];
      pages.push(booked);
      for (const t of data?.transactions || []) {
        // Pending items change IDs when they book: each sync replaces the account's pending set.
        const pending = t.status === 'PDNG';
        if (t.status && t.status !== 'BOOK' && !pending) {
          complete = false;
          continue;
        }
        const row = toTransaction(t, account);
        if (!row) {
          complete = false;
          continue;
        }
        // Rows with no payee or text: ask for that transaction's details, keeping the list's identity. A few booked
        // rows per user-present sync only: background calls are scarce and go to balances and the list.
        if (
          asked &&
          !pending &&
          nameless(t) &&
          typeof t.transaction_id === 'string' &&
          /[^.]/.test(t.transaction_id) &&
          lookups < MOST_LOOKUPS
        ) {
          lookups++;
          let more = null;
          try {
            more = await call(
              `/accounts/${encodeURIComponent(a.uid)}/transactions/${encodeURIComponent(t.transaction_id)}`,
              { headers },
            );
          } catch {
            // The bank doesn't offer this, is slow or has had enough for today: no more are asked for in this sync.
            lookups = MOST_LOOKUPS;
          }
          const named =
            more && typeof more === 'object' && !nameless(more)
              ? toTransaction({ ...t, ...namingFields(more) }, account)
              : null;
          if (named) {
            empty = 0;
            row.description = named.description;
            if (named.counterparty) row.counterparty = named.counterparty;
            if (named.mcc) row.mcc = named.mcc;
            // What the list alone came with no longer describes the row.
            delete row.bankFields;
          } else if (more && ++empty >= 3) {
            // Three in a row with nothing more in their details: this bank has no names to give there.
            lookups = MOST_LOOKUPS;
          }
        }
        if (!pending && (!t.booking_date || t.status !== 'BOOK')) complete = false;
        if (!pending) booked.push(row.date);
        markRow(row, pending, seen);
        if (kept.has(row.externalId)) continue;
        kept.add(row.externalId);
        transactions.push(row);
      }
      key = data?.continuation_key || null;
      if (!key) return coverage();
      // A key that comes back would go round in circles.
      if (pagesLeft <= 0 || keys.has(key)) {
        complete = false;
        unread = unreadDays(isoDay(from), end, pages, OVERLAP_DAYS);
        return coverage();
      }
      keys.add(key);
    }
  };
  // The days an earlier sync left, read on with the pages this one has to spare.
  const goOn = async coverage => {
    let unread = coverage.unread ?? null;
    let further = true;
    if (left && unread) {
      // This sync was cut short too: one stretch that holds both.
      unread = {
        from: left.from < unread.from ? left.from : unread.from,
        to: left.to > unread.to ? left.to : unread.to,
      };
      further = false;
    } else if (left) {
      // Days this sync has just read need no second read.
      const to = left.to > coverage.from ? coverage.from : left.to;
      unread = left.from < to ? { ...left, to } : null;
      further = !unread || pagesLeft > 0;
      if (unread && further) {
        try {
          unread = (await read(new Date(`${left.from}T00:00:00Z`), to)).unread ?? null;
          // Less than the days read twice is hardly a step.
          further = !unread || spanOf(left) - spanOf(unread) > OVERLAP_DAYS;
        } catch (error) {
          warnings.push(`${a.name}: older transactions couldn't be read this time (${error.message})`);
        }
      }
    }
    if (unread) {
      // Days already read are asked for again, so a sync that got no further needs more pages, not the same ones.
      const pages = further ? budget : Math.min(budget * 2, MOST_PAGES);
      const stuck = !further && budget === MOST_PAGES;
      warnings.push(
        `${a.name}: history is incomplete. Transactions from ${unread.from} to ${unread.to} ${
          stuck
            ? 'couldn’t all be read from this bank; a statement file can fill them in.'
            : 'are read in parts; sync again to go on.'
        }`,
      );
      unread = { from: unread.from, to: unread.to, ...(pages > MAX_PAGES ? { pages } : {}) };
    }
    const { unread: _own, ...rest } = coverage;
    return { ...rest, ...(unread ? { unread } : {}) };
  };
  const before = transactions.length;
  try {
    return await goOn(await read(since));
  } catch (error) {
    // Some banks reject long periods; fall back to the 90 days PSD2 always allows.
    const ninety = days(ctx.now(), -90);
    // A fault of the bank's own passes, and the next sync asks for the whole period again.
    if (error.code !== 'provider' || error.passing || since >= ninety) throw error;
    transactions.splice(before);
    kept.clear();
    pagesLeft = budget;
    const coverage = await goOn(await read(ninety));
    warnings.push(`${a.name}: the bank only shares recent history, so transactions start ${isoDay(ninety)}.`);
    return coverage;
  }
}

export default defineConnector({
  id: 'enablebanking',
  version: 1,
  status: 'stable', // verified with a real account
  name: 'Banks via Enable Banking',
  category: 'bank',
  description: 'Current accounts, savings and cards from 2,500+ European banks, e.g. ING, BBVA, Nordea, Revolut.',
  regions: ['Europe'],
  website: 'https://enablebanking.com',
  docs: 'https://enablebanking.com/docs/api/quick-start',
  provides: ['balances', 'transactions'],
  reach: { days: 730, perDay: 4 },
  auth: {
    type: 'redirect',
    consentDays: CONSENT_DAYS,
    steps: [
      'Create a free account at enablebanking.com and open the Control Panel.',
      'Register a Production application. Choose “Generate in the browser” to get a private key (.pem) and copy the application ID.',
      'Add this redirect URL to the application: {redirectUrl}',
      'Activate it in restricted mode by linking your own accounts (“Link accounts”, sign in at your bank once).',
      'Paste the application ID and private key below, choose your bank, then approve access at your bank.',
    ],
    fields: [
      { name: 'appId', label: 'Application ID', type: 'text', placeholder: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' },
      {
        name: 'privateKey',
        label: 'Private key (.pem contents)',
        type: 'textarea',
        placeholder: '-----BEGIN PRIVATE KEY-----',
      },
      {
        name: 'bank',
        label: 'Bank name',
        type: 'text',
        placeholder: 'e.g. ING',
        help: 'As listed by Enable Banking, e.g. ING, BBVA, Nordea.',
      },
      { name: 'country', label: 'Bank country (2 letters)', type: 'text', placeholder: 'e.g. GR' },
    ],
  },

  validate(input) {
    const value = name => (typeof input?.[name] === 'string' ? input[name].trim() : '');
    const appId = value('appId');
    const privateKey = value('privateKey');
    const bank = value('bank');
    const country = value('country').toUpperCase();
    if (!/^[0-9a-f-]{20,64}$/i.test(appId)) {
      throw new ConnectorError('credentials', 'Enter the application ID from the Enable Banking Control Panel.');
    }
    try {
      createPrivateKey(privateKey);
    } catch {
      throw new ConnectorError(
        'credentials',
        'The private key is not a valid PEM key. Paste the full contents of the .pem file.',
      );
    }
    if (!bank || bank.length > 120) throw new ConnectorError('credentials', 'Enter your bank’s name, e.g. ING.');
    if (!/^[A-Z]{2}$/.test(country)) {
      throw new ConnectorError('credentials', 'Enter the bank’s country as two letters, e.g. GR.');
    }
    return { appId, privateKey, bank, country };
  },

  /** Approving access again: the accounts known so far, so the new approval's are matched to them. */
  reconnect: (credentials, before) => ({
    ...credentials,
    accountsBefore: before.accounts ?? before.accountsBefore ?? [],
  }),

  async authorize(ctx) {
    const call = client(ctx);
    // Check the setup first, so mistakes get a precise fix instead of a failed bank redirect.
    const app = await call('/application');
    if (app?.environment && app.environment !== 'PRODUCTION') {
      throw new ConnectorError(
        'setup',
        'This Enable Banking application is a Sandbox app, which only offers test banks. In the Control Panel, register a new application with environment “Production”, link your accounts, and use its ID and key here.',
      );
    }
    if (Array.isArray(app?.redirect_urls) && !app.redirect_urls.includes(ctx.redirectUrl)) {
      const allowed = app.redirect_urls.filter(u => typeof u === 'string' && /^https?:\/\//.test(u)).slice(0, 5);
      throw new ConnectorError(
        'setup',
        allowed.length
          ? `Olvos’s return address (${ctx.redirectUrl}) isn’t registered in your Enable Banking application. It allows: ${allowed.join(', ')}. Use one of those, or add Olvos’s address in the Control Panel.`
          : `Add this redirect URL to your Enable Banking application: ${ctx.redirectUrl}`,
        { allowedRedirectUrls: allowed },
      );
    }
    const listed = (await call('/aspsps', { query: { country: ctx.credentials.country } }))?.aspsps || [];
    const bank = listed.find(a => a.name.toLowerCase() === ctx.credentials.bank.toLowerCase());
    if (listed.length && !bank) {
      const near = listed
        .map(a => a.name)
        .filter(n => n.toLowerCase().includes(ctx.credentials.bank.toLowerCase().slice(0, 4)))
        .slice(0, 5);
      throw new ConnectorError(
        'setup',
        `Enable Banking has no bank named “${ctx.credentials.bank}” in ${ctx.credentials.country}.${
          near.length
            ? ` Did you mean: ${near.join(', ')}?`
            : ` Available: ${listed
                .slice(0, 8)
                .map(a => a.name)
                .join(', ')}${listed.length > 8 ? '…' : ''}.`
        }`,
      );
    }
    const aspspName = bank?.name ?? ctx.credentials.bank;
    const validUntil = days(ctx.now(), CONSENT_DAYS).toISOString();
    const data = await call('/auth', {
      method: 'POST',
      body: {
        access: { valid_until: validUntil },
        aspsp: { name: aspspName, country: ctx.credentials.country },
        state: ctx.state,
        redirect_url: ctx.redirectUrl,
        psu_type: 'personal',
      },
    });
    if (typeof data?.url !== 'string' || !data.url.startsWith('https://')) {
      throw new ConnectorError('invalid_response', 'Enable Banking did not return a bank sign-in link.');
    }
    return {
      url: data.url,
      pending: { authorizationId: data.authorization_id ?? null, requiredPsuHeaders: bank?.required_psu_headers || [] },
    };
  },

  async complete(ctx, query) {
    if (query.error) {
      throw new ConnectorError(
        'authorization',
        query.error === 'access_denied'
          ? 'The bank did not grant access: the request was declined or cancelled.'
          : 'The bank did not grant access. Try connecting again.',
      );
    }
    if (!query.code) {
      throw new ConnectorError(
        'authorization',
        'The bank returned without an authorization code. Try connecting again.',
      );
    }
    const call = client(ctx);
    const session = await call('/sessions', { method: 'POST', body: { code: String(query.code) } });
    if (!session?.session_id || !Array.isArray(session.accounts)) {
      throw new ConnectorError('invalid_response', 'Enable Banking returned an unexpected session.');
    }
    const { accountsBefore: before = [], ...credentials } = ctx.credentials;
    const accounts = session.accounts
      .filter(a => a.uid)
      .map(a => {
        const type = accountType(a);
        const account = {
          uid: a.uid,
          name: accountName(a),
          currency: a.currency,
          kind: accountKind(a),
          ...(type ? { type } : {}),
        };
        const hash = typeof a.identification_hash === 'string' ? a.identification_hash : null;
        return { ...account, id: lastingId(account, hash, before), ...(hash ? { hash } : {}) };
      });
    if (!accounts.length) {
      throw new ConnectorError(
        'authorization',
        'No accounts were shared. In restricted mode, link the accounts in the Enable Banking Control Panel first.',
      );
    }
    return {
      credentials: {
        ...credentials,
        sessionId: session.session_id,
        accounts,
        requiredPsuHeaders: ctx.pending?.requiredPsuHeaders || [],
      },
      consentExpiresAt: session.access?.valid_until ?? days(ctx.now(), CONSENT_DAYS).toISOString(),
    };
  },

  async read(ctx) {
    const call = client(ctx);
    const headers = await psuHeaders(ctx, call);
    const accounts = [];
    const transactions = [];
    const warnings = [];
    const failures = [];
    const transactionCoverage = [];
    for (const a of ctx.credentials.accounts || []) {
      // One account failing (e.g. a card without balances) must not hide the others.
      try {
        const reported = (await call(`/accounts/${encodeURIComponent(a.uid)}/balances`, { headers }))?.balances;
        const balance = pickBalance(reported);
        if (!balance) {
          warnings.push(`${a.name}: the bank returned no balance, so it was left out.`);
          continue;
        }
        const currency = balance.balance_amount.currency;
        const signed = toAmount(balance.balance_amount.amount, currency);
        let amount = absAmount(signed);
        if (a.kind === 'Cash' && signed.startsWith('-')) {
          amount = toAmount('0', currency);
          warnings.push(
            `${a.name} is overdrawn by ${absAmount(signed)} ${currency}; record the overdraft as a debt if you want it in net worth.`,
          );
        }
        if (a.kind === 'Debt' && !signed.startsWith('-') && Number(signed) > 0) {
          warnings.push(
            `${a.name}: the card balance is reported as a positive figure; check whether it is the amount owed.`,
          );
        }
        const account = {
          externalId: a.id ?? a.uid,
          name: a.name,
          institution: ctx.credentials.bank,
          // Enable Banking publishes each bank's logo at a predictable address.
          logo: bankLogo(ctx.credentials),
          kind: a.kind,
          ...(a.type ? { type: a.type } : {}),
          currency,
          amount,
          // Saved with each month's net worth: a month whose basis changed has no growth to report.
          balanceBasis: balanceBasis(balance.balance_type),
          balanceEvidence: (reported || [])
            .filter(
              b =>
                b.balance_type === 'CLBD' &&
                /^\d{4}-\d{2}-\d{2}$/.test(b.reference_date || '') &&
                b.balance_amount?.currency === currency &&
                (a.kind !== 'Debt' || Number(b.balance_amount.amount) <= 0),
            )
            .map(b => ({
              basis: 'closing-booked',
              date: b.reference_date,
              currency,
              amount: toAmount(b.balance_amount.amount, currency),
            })),
          asOf: `${balance.reference_date || isoDay(ctx.now())}T00:00:00.000Z`,
        };
        accounts.push(account);
        try {
          transactionCoverage.push(await readTransactions(call, headers, a, account, ctx, transactions, warnings));
        } catch (error) {
          transactionCoverage.push({
            accountExternalId: account.externalId,
            from: isoDay(days(ctx.now(), -FIRST_SYNC_DAYS)),
            to: isoDay(ctx.now()),
            status: 'missing',
            dateBasis: 'booking',
            pendingCount: transactions.filter(t => t.accountExternalId === account.externalId && t.pending).length,
          });
          warnings.push(`${a.name}: transactions unavailable (${error.message})`);
        }
      } catch (error) {
        failures.push(error);
        warnings.push(`${a.name}: ${error.message}`);
      }
    }
    if (!accounts.length) {
      throw failures[0] || new ConnectorError('provider', 'The bank returned no accounts with balances.');
    }
    return { version: 1, fetchedAt: ctx.now().toISOString(), accounts, transactions, transactionCoverage, warnings };
  },
});
