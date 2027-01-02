// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Importing a file: read it, show what would happen, then do exactly that. Every source of rows ends here, so duplicate
// checks, categories and review work the same as for a bank connection.
import { createHmac, randomBytes, randomUUID } from 'node:crypto';

import { history, withValuation } from '../../shared/accounts/valuations.mjs';
import { CATEGORIES, MAX_SPLITS, SPENDING_CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { currencies, dateValid, minor, toAmount } from '../../shared/core/domain.mjs';
import { ADMIN_ID as ADMIN, ownersOf } from '../../shared/core/ownership.mjs';
import { addDays, localDate } from '../../shared/core/period.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept, putQuietly } from '../lib/kept.mjs';
import { createChanges } from '../storage/changes.mjs';
import { hash } from '../storage/history.mjs';
import { signature } from '../storage/transactions.mjs';
import { kindFor, startingCategory } from './cardrows.mjs';
import { COLUMN_NAMES, DATE_ORDERS, FORMAT_NAMES, MAX_ROWS, readFile, TOO_LONG } from './fileformats.mjs';

const KEY = kept('importMappings', 'imports', isObject);
const SAMPLE = 5;
/** How many kinds of file are remembered, and the longest header row one is known by. */
const MAX_MAPPINGS = 200;
const MAX_HEADERS = 4000;
const MAX_PROBLEMS = 5;
const OVERLAP_DAYS = 3; // a bank and a statement can date one payment a few days apart
const MOSTLY = 0.7;
/** The account a statement would create, in a preview: nothing is stored under it. */
const NEW = '__new';
const MAX_NAME = 80;

/** Which account each statement belongs to: a keyed hash of its identifier (or of its rows) to an account id. */
const LINKS = kept('statementLinks', 'imports', isObject);
/** The installation's own key for those hashes, sealed in the sign-in store, which no backup or export carries. */
const SECRET = 'statement-link-key'; // secret-scan: allow (the name of a sealed row, not a value)
/** An identifier shown as its last four characters, as banks print it. */
const masked = identity => (identity ? `••${identity.replace(/^.*:/, '').slice(-4)}` : null);

/** A statement's balance as an account amount: owed on a card, held on a current account; null when it can't be one. */
function amountOf(balance, kind, currency) {
  if (!balance) return null;
  const value = kind === 'Debt' ? -balance.amount : balance.amount;
  return value >= 0 ? value.toFixed(currencies[currency]) : null;
}

/**
 * A saved value carries only a date when it is written as one, or at exactly midnight UTC: providers that report a
 * reference day store it that way, and a real read at that instant is not something to assume.
 */
const datePrecision = asOf => /^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.0+)?Z)?$/.test(asOf);
/** The day a saved value is for: its date as written, or the server's calendar day of a real moment. */
const savedDay = asOf => {
  const value = String(asOf);
  if (datePrecision(value)) return value.slice(0, 10);
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : localDate(time);
};
/** Order within a day: a date alone counts from the start of that day where the server is, before any time in it. */
const moment = asOf => {
  const value = String(asOf);
  if (!datePrecision(value)) return Date.parse(value);
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};
const readAt = valuation => Date.parse(valuation.importedAt ?? '') || 0;
const serverZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** A split an Olvos export holds, kept as one set by hand is. Parts it couldn't hold leave the payment whole. */
function splitOf(row, decimals) {
  if (!row.splits) return {};
  const splits = row.splits.map(part => ({ category: part.category, amount: part.amount.toFixed(decimals) }));
  const whole = splits.length <= MAX_SPLITS && splits.every(part => SPENDING_CATEGORIES.includes(part.category));
  return whole ? { splits, categoryManual: true } : {};
}

export function createImporter(store, categories, fx, { changes = createChanges(store) } = {}) {
  const mappings = () => store.cache.get(KEY) ?? {};
  const keyOf = headers => headers.join('|').toLowerCase();
  /** Keeps how this kind of file was read: only what was chosen among its own columns, for the latest files. */
  function remembered(headers, { dates, decimal, ...columns }) {
    const key = keyOf(headers);
    if (key.length > MAX_HEADERS) return;
    const chosen = Object.entries(columns).filter(
      ([name, column]) => COLUMN_NAMES.includes(name) && (column === null || headers.includes(column)),
    );
    const { [key]: _was, ...others } = mappings();
    putQuietly(store, KEY, {
      ...Object.fromEntries(Object.entries(others).slice(1 - MAX_MAPPINGS)),
      [key]: {
        ...Object.fromEntries(chosen),
        ...(DATE_ORDERS.includes(dates) ? { dates } : {}),
        ...(['.', ','].includes(decimal) ? { decimal } : {}),
      },
    });
  }

  /**
   * Payments the account already has from another source: same direction and amount within a few days. Each stored
   * row answers for one file row, so a second identical coffee is still new. Rows from earlier files are left to the
   * exact match: a book bought on the 1st isn't last month's gym on the 29th.
   */
  function overlaps(transactions) {
    const found = new Set();
    const cards = new Set(
      store
        .accounts()
        .accounts.filter(a => a.kind === 'Debt')
        .map(a => a.id),
    );
    // Money into a card is a repayment, also where an earlier import saved it as income.
    const directionOf = t => {
      const kind = t.originalKind ?? t.kind;
      return kind === 'Income' && cards.has(t.accountId) ? 'Transfer' : kind;
    };
    for (const [accountId, rows] of Map.groupBy(transactions, t => t.accountId)) {
      const taken = new Set(rows.map(signature));
      // An earlier file's row answers only inside this file's own dates: the same weeks exported again (another
      // format, reworded) overlap, but the last days of the statement before, next to this one's first, don't.
      const dates = rows.map(t => t.date).sort();
      const within = t => t.sourceEvidence?.origin !== 'file' || (t.date >= dates[0] && t.date <= dates.at(-1));
      // By direction, amount and day; each list ends with the first of them, as the ledger has them.
      const key = (direction, amount, date) => `${direction}|${Number(amount)}|${date}`;
      const free = new Map();
      store.transactions
        .forAccount(accountId)
        .filter(t => !t.pending && within(t) && !taken.has(signature(t)))
        .forEach((t, i) => {
          const at = key(directionOf(t), t.amount, t.date);
          if (!free.has(at)) free.set(at, []);
          free.get(at).push(i);
        });
      for (const places of free.values()) places.reverse();
      for (const t of rows) {
        if (store.transactions.exists(t)) continue;
        const direction = directionOf(t);
        // The nearest in date answers, so a reworded export can't pair one payment with its neighbour's twin.
        for (let gap = 0; gap <= OVERLAP_DAYS; gap++) {
          const near = [addDays(t.date, -gap), addDays(t.date, gap)]
            .map(date => free.get(key(direction, t.amount, date)))
            .filter(places => places?.length)
            .sort((a, b) => a.at(-1) - b.at(-1));
          if (!near.length) continue;
          near[0].pop();
          found.add(t);
          break;
        }
      }
    }
    return found;
  }

  function build({ name, text, accountId, mapping, accounts = {}, flip }, proposed = null) {
    const known = proposed ? [...store.accounts().accounts, proposed] : store.accounts().accounts;
    const peek = readFile(name, text);
    const saved = peek.headers?.length ? mappings()[keyOf(peek.headers)] : null;
    const file = saved ? readFile(name, text, saved) : peek;
    const used = { ...file.mapping, ...mapping };
    const read = file.read ? file.read(used) : file.rows;
    if (read.length > MAX_ROWS) {
      throw fail(TOO_LONG);
    }
    // Card statements often show purchases as positive. On a card, that reads as money in, so it's offered the other way.
    const destination = known.find(a => a.id === accountId);
    const signed = read.filter(r => !r.kind && r.amount);
    const positive = signed.filter(r => r.amount > 0).length;
    const flips = destination?.kind === 'Debt' && !!signed.length && positive / signed.length >= MOSTLY;
    const flipped = flip ?? flips;
    const rows = flipped ? read.map(r => (r.kind ? r : { ...r, amount: -r.amount })) : read;
    const fileAccounts = [...new Set(rows.map(r => r.account).filter(Boolean))];
    const problems = [];
    // Rows in a currency other than their account's: never stored, as their amounts would be relabelled, not converted.
    const mismatched = new Map();
    const seen = new Map();
    const repeats = new Set();
    const transactions = [];
    const ignored = { count: 0 };
    rows.forEach((r, i) => {
      const target = r.account ? accounts[r.account] : accountId;
      if (!target) {
        ignored.count++;
        return;
      }
      const account = known.find(a => a.id === target);
      if (!account) throw fail('Choose an account.');
      const decimals = currencies[account.currency];
      const problem =
        !r.date || !dateValid(r.date)
          ? 'no readable date'
          : !Number.isFinite(r.amount)
            ? 'no readable amount'
            : Number(r.amount.toFixed(decimals)) !== r.amount
              ? `more decimals than ${account.currency} has`
              : null;
      if (r.amount === 0) return; // an empty entry, such as a budget line
      // Any currency the file names, supported here or not, must be the account's.
      const reported = String(r.currency ?? file.currency ?? '')
        .trim()
        .toUpperCase();
      if (/^[A-Z]{3}$/.test(reported) && reported !== account.currency) {
        mismatched.set(account.id, { account: account.name, file: reported, accountCurrency: account.currency });
        return;
      }
      if (problem) {
        problems.push({ row: i + 1, message: problem });
        return;
      }
      // Two equal payments on one day are real, so the second gets its own identity. Importing again finds the same.
      const same = `${target}|${r.date}|${r.description}|${r.amount}`;
      const nth = (seen.get(same) ?? 0) + 1;
      seen.set(same, nth);
      // The second of two payees paying the same that day gets their name in it too, so neither repeat is lost.
      let repeat = nth > 1 ? `file:${r.date}:${r.amount}:${nth}` : undefined;
      if (repeat && repeats.has(repeat)) repeat = `${repeat}:${hash([r.description])}`;
      if (repeat) repeats.add(repeat);
      // A bank's own reference can be longer than a row keeps: its hash stands for it, the same each time.
      const given = r.externalId ?? repeat;
      const externalId = given?.length > 160 ? `file:${hash([given])}` : given;
      const kind = r.kind ?? kindFor(r.amount < 0, account);
      const row = {
        id: randomUUID(),
        sourceEvidence: {
          externalId: `file:${hash([target, r.date, r.description, r.amount, nth])}`,
          date: r.date,
          dateBasis: 'reported',
          amount: r.amount.toFixed(currencies[account.currency]),
          currency: account.currency,
          origin: 'file',
          originalAmount: read[i].amount.toFixed(currencies[account.currency]),
          signFlipped: flipped && !r.kind,
        },
        accountId: target,
        date: r.date,
        description: (r.description || 'Imported transaction').slice(0, 300),
        amount: Math.abs(r.amount).toFixed(currencies[account.currency]),
        kind,
        category: CATEGORIES.includes(r.category) ? r.category : startingCategory(kind),
        ...(externalId ? { externalId } : {}),
        ...(r.note ? { note: r.note.slice(0, 500) } : {}),
        ...splitOf(r, decimals),
      };
      // Imported by a version that read a card's repayment as income: the same row, so it isn't added again.
      const earlier = {
        ...row,
        kind: 'Income',
        category: r.category && row.category === r.category ? r.category : 'Uncategorized',
      };
      transactions.push(!r.kind && kind === 'Transfer' && store.transactions.exists(earlier) ? earlier : row);
    });
    return {
      file,
      used,
      rows,
      mismatched: [...mismatched.values()],
      fileAccounts,
      problems,
      transactions,
      ignored,
      flipped,
      flippable: destination?.kind === 'Debt',
    };
  }

  /** The rows and their evidence, written inside the caller's transaction. */
  function save(chosen) {
    for (const t of chosen) {
      const archive = store.history.ensure('file', t.accountId, 'Imported transactions');
      store.history.put(archive, 'ledger', t.sourceEvidence, { type: 'statement' });
    }
    return store.transactions.insert(chosen, { fresh: true });
  }

  /**
   * A one-way key of a statement's account: an HMAC with this installation's secret, so the account number can't be
   * worked back from it, and it is never stored or sent. A file naming no account is known by its rows instead, so the
   * same file sent twice (a second press, another tab) finds the account the first made.
   */
  function linkKey(file, rows, { create = true } = {}) {
    const id = file.statement?.identity;
    const text = id
      ? `identity\n${id}`
      : rows.length
        ? `rows\n${JSON.stringify(rows.map(r => [r.date, r.description ?? '', r.amount]).sort())}`
        : null;
    if (!text) return null;
    try {
      let saved = store.auth.get(SECRET);
      // With no secret yet nothing was ever linked, so a read that must change nothing has nothing to find.
      if (!saved?.sealed && !create) return null;
      if (!saved?.sealed) {
        saved = { sealed: store.auth.seal(randomBytes(32).toString('base64'), SECRET) };
        store.auth.put(SECRET, saved);
      }
      const secret = Buffer.from(store.auth.open(saved.sealed, SECRET), 'base64');
      return createHmac('sha256', secret).update(text).digest('base64url');
    } catch {
      // A data folder moved without its encryption key can't open the secret: the import works, without matching.
      return null;
    }
  }
  const links = () => store.cache.get(LINKS) ?? {};
  /** The account a key belongs to, across the household; `seen`: whether the viewer can see it. */
  function linkedTo(key) {
    const saved = key ? links()[key] : null;
    const id = saved?.id ?? saved;
    const account = id && store.allAccounts().accounts.find(a => a.id === id);
    if (!account) return null;
    // Whoever imports a file can write any account number in it, so someone else's link never leads the admin's
    // statement into an account that isn't partly theirs.
    const viewer = currentViewer();
    if (viewer?.role !== 'member' && !ownersOf(account)[ADMIN] && saved?.by !== ADMIN) return null;
    return { id, seen: store.accounts().accounts.some(a => a.id === id) };
  }
  function link(key, accountId) {
    if (!key) return;
    const kept = new Set(store.allAccounts().accounts.map(a => a.id));
    const next = Object.fromEntries(Object.entries(links()).filter(([, saved]) => kept.has(saved?.id ?? saved)));
    store.cache.put(LINKS, { ...next, [key]: { id: accountId, by: currentViewer()?.id ?? ADMIN } });
  }
  const currencyOf = file => (Object.hasOwn(currencies, file.currency ?? '') ? file.currency : null);
  /** A currency the file names that Olvos can't keep: no account can take its amounts. */
  const unsupported = file => {
    const code = String(file.currency ?? '')
      .trim()
      .toUpperCase();
    return /^[A-Z]{3}$/.test(code) && !Object.hasOwn(currencies, code) ? code : null;
  };

  /**
   * What a later statement of an account linked to it says about its balance: a newer one (any, while it is unknown),
   * or null. `amount` null: a balance an account can't hold (overdrawn, a card in credit), so it becomes unknown.
   * Never for an account chosen by hand for the first time, or a connected one, whose source says its value.
   */
  function nextBalance(file, account, key) {
    const balance = file.statement?.balance;
    if (!balance || !key || account.source || linkedTo(key)?.id !== account.id) return null;
    if (currencyOf(file) !== account.currency) return null;
    const amount = amountOf(balance, account.kind, account.currency);
    if (!account.balanceUnknown) return balance.date > account.asOf ? { amount, date: balance.date } : null;
    // Unknown since it was made: any real closing balance says it. Unknown after being known (its earlier values kept
    // in its history): only one from the day it became unknown on, never an older one from before.
    const since = account.valuations?.length ? (account.unknownFrom?.at(-1) ?? account.asOf) : null;
    if (since && balance.date < since) return null;
    if (amount === null && balance.date <= account.asOf) return null;
    return { amount, date: balance.date };
  }
  /** The account with that balance, the one before kept in its history. */
  function withBalance(account, { amount, date }) {
    if (amount !== null) return withValuation(account, { date, amount });
    const valuations = history(account);
    // The first day it became unknown is kept apart from `asOf` (the latest statement seen), so every day from then
    // until a later known value stays unknown.
    const unknownFrom = account.balanceUnknown ? account.unknownFrom : [...(account.unknownFrom ?? []), date];
    return {
      ...account,
      ...(valuations.length ? { valuations } : {}),
      ...(unknownFrom?.length ? { unknownFrom } : {}),
      amount: (0).toFixed(currencies[account.currency]),
      asOf: date,
      balanceUnknown: true,
    };
  }
  function saveBalance(account, change) {
    if (!change) return;
    const next = withBalance(account, change);
    store.saveAccounts({ accounts: store.accounts().accounts.map(a => (a.id === account.id ? next : a)) });
  }

  /** What the file says about its account, as a preview shows it: the identifier only as its last characters. */
  function statementOf(file, rows, accountId) {
    const s = file.statement ?? {};
    const currency = currencyOf(file);
    const kind = s.kind ?? 'Cash';
    const amount = currency ? amountOf(s.balance, kind, currency) : null;
    const key = linkKey(file, rows);
    const found = linkedTo(key);
    const account = store.accounts().accounts.find(a => a.id === accountId);
    const change = account && nextBalance(file, account, key);
    return {
      identity: masked(s.identity),
      institution: s.institution ?? null,
      name: s.name ?? null,
      currency,
      kind,
      balance: amount === null ? null : { amount, date: s.balance.date },
      match: found?.seen ? found.id : null,
      // What importing into the chosen account does to its balance, said before it happens.
      balanceChange: change || null,
    };
  }

  /** The account a statement would create, before it has a name or an exchange rate, and the file read. */
  function proposed(input, { currencyNeeded = true } = {}) {
    const file = readFile(input.name, input.text);
    const s = file.statement ?? {};
    const chosen = Object.hasOwn(currencies, input.currency ?? '') ? input.currency : null;
    const currency = currencyOf(file) ?? chosen;
    if (!currency && currencyNeeded) throw fail('Choose a currency.');
    // The preview works before a currency is chosen; nothing is stored in it.
    const unit = currency ?? 'EUR';
    const kind = s.kind ?? 'Cash';
    const amount = amountOf(s.balance, kind, unit);
    return {
      id: NEW,
      name: NEW,
      institution: s.institution?.slice(0, MAX_NAME) || 'Manual',
      kind,
      ...(s.type ? { type: s.type } : {}),
      currency: unit,
      // Only movements, or a balance an account can't hold: unknown rather than zero, and said wherever it shows.
      amount: amount ?? (0).toFixed(currencies[unit]),
      ...(amount === null ? { balanceUnknown: true } : {}),
      asOf: s.balance?.date ?? localDate(new Date()),
    };
  }
  async function rateFor(currency) {
    if (currency === 'EUR') return { fx: '1', fxDate: localDate(new Date()) };
    try {
      const { fx: rate, fxDate, fxProvider } = await fx.toEUR(currency);
      return { fx: rate, fxDate, ...(fxProvider ? { fxProvider } : {}) };
    } catch (error) {
      // A currency that never has a daily rate won't have one later either: retrying can't help.
      if (error?.never) {
        throw fail(
          `There is no daily exchange rate for ${currency}, so a new account can't be made in it. Nothing was saved. Import into an account you already have in ${currency}.`,
        );
      }
      throw fail(`No exchange rate for ${currency} right now. Nothing was saved. Try again later.`, 503);
    }
  }

  /**
   * After importing into a chosen account: it learns the statement's identity when no account has it, so the next one
   * finds it, and takes a newer balance only when it already was this statement's account.
   */
  function remember(file, rows, accountId) {
    if (!file.statement?.identity) return;
    const account = store.accounts().accounts.find(a => a.id === accountId);
    if (!account || account.source) return;
    const key = linkKey(file, rows);
    saveBalance(account, nextBalance(file, account, key));
    if (!linkedTo(key) && !store.cache.unreadable?.(LINKS)) link(key, account.id);
  }

  /** The sample workspace holds no real entries: importing waits for Start with my own data. */
  const ownData = () => {
    if (store.accounts().demo) {
      throw fail(
        'Start with your own data first: the sample workspace can’t hold real entries. Nothing was imported.',
        409,
      );
    }
  };
  /** Rows in another currency than their account's are refused whole, never relabelled. */
  const sameCurrency = mismatched => {
    if (!mismatched.length) return;
    const [first] = mismatched;
    throw fail(
      `This file’s amounts are in ${first.file}, but ${first.account} keeps ${first.accountCurrency}. Nothing was imported. Choose an account in ${first.file}, or add one.`,
      409,
    );
  };

  return {
    /** What importing this file would do. Accounts and transactions stay unchanged; statement matching may make its key. */
    preview(input) {
      const proposal = input.accountId === NEW ? proposed(input, { currencyNeeded: false }) : null;
      const { file, used, rows, fileAccounts, problems, transactions, ignored, flipped, flippable, mismatched } = build(
        input,
        proposal,
      );
      const overlap = overlaps(transactions);
      const chosen = transactions.filter(t => !store.transactions.exists(t) && (input.keepOverlaps || !overlap.has(t)));
      const fresh = chosen.length;
      return {
        format: file.format,
        formatName: FORMAT_NAMES[file.format],
        total: rows.length,
        fresh,
        existing: transactions.filter(t => store.transactions.exists(t)).length,
        overlaps: overlap.size,
        overlapExamples: [...overlap]
          .slice(0, SAMPLE)
          .map(({ date, description, amount }) => ({ date, description, amount })),
        flipped,
        flippable,
        ignored: ignored.count,
        problems: problems.slice(0, MAX_PROBLEMS),
        problemCount: problems.length,
        // The days the new rows cover, so the page can open on them once they are in.
        dates: chosen.length
          ? {
              from: chosen.reduce((min, t) => (t.date < min ? t.date : min), chosen[0].date).slice(0, 10),
              to: chosen.reduce((max, t) => (t.date > max ? t.date : max), chosen[0].date).slice(0, 10),
            }
          : null,
        sample: chosen
          .slice(0, SAMPLE)
          .map(({ date, description, amount, kind, category }) => ({ date, description, amount, kind, category })),
        headers: file.needsMapping ? file.headers : [],
        mapping: used,
        datesSure: file.sure ?? true,
        columnsGuessed: Boolean(file.guessed),
        fileAccounts,
        // A statement in another currency would store wrong amounts, so it's worth saying before anything happens.
        currencyMismatch: mismatched[0]?.file ?? unsupported(file) ?? null,
        statement: fileAccounts.length ? null : statementOf(file, rows, input.accountId),
      };
    },
    /**
     * What a single-account OFX statement says its closing balance was, beside the balance saved for the same account
     * on the same day. Information only: a saved balance is a value for some time of that day, a statement's ledger
     * balance one at its close, so the two may differ for good reasons; no match, difference or fix is offered, and
     * nothing is saved. The account is the one chosen, or the one this statement was linked to before, when the viewer
     * sees it.
     */
    compare({ name, text, accountId = null }) {
      const file = readFile(name, text);
      const s = file.statement ?? {};
      if (file.format !== 'ofx' || (file.statements ?? 0) !== 1 || s.kind === 'Debt') return { status: 'unsupported' };
      const currency = currencyOf(file);
      const raw = String(s.balanceText ?? '').trim();
      // "1,234" could be a thousands group or three decimals, so a comma before exactly three digits is refused.
      if (!currency || !s.balance || !/^-?\d+(?:[.,]\d+)?$/.test(raw) || /,\d{3}$/.test(raw)) {
        return { status: 'unsupported' };
      }
      const precision = currencies[currency];
      let amount;
      try {
        // More decimals than the currency has is refused, never rounded into a near-equal number.
        amount = toAmount(minor(raw.replace(',', '.'), precision), precision);
      } catch {
        return { status: 'unsupported' };
      }
      const statement = { amount, date: s.balance.date, currency };
      const visible = store.accounts().accounts;
      const found = linkedTo(linkKey(file, file.rows ?? [], { create: false }));
      const id = accountId ?? (found?.seen ? found.id : null);
      const account = id ? visible.find(a => a.id === id) : null;
      if (!account) return { status: 'choose-account', statement };
      const which = { id: account.id, name: account.name, currency: account.currency };
      if (account.kind !== 'Cash') return { status: 'unsupported', statement, account: which };
      if (account.currency !== currency) return { status: 'currency-differs', statement, account: which };
      const day = statement.date;
      const same = (account.source ? store.sources.valuations(account.source.connectionId) : [])
        .filter(
          v =>
            v.accountId === account.id &&
            v.currency === currency &&
            typeof v.amount === 'string' &&
            savedDay(v.asOf) === day,
        )
        .sort((a, b) => moment(a.asOf) - moment(b.asOf) || readAt(a) - readAt(b));
      const last = same.at(-1);
      if (!last) return { status: 'no-same-day', statement, account: which };
      // Values for the same moment, read at the same (or no known) time but differing, can't be told apart.
      const tied = same.filter(v => moment(v.asOf) === moment(last.asOf) && readAt(v) === readAt(last));
      if (new Set(tied.map(v => v.amount)).size > 1) {
        return { status: 'several-same-day', statement, account: which, count: tied.length };
      }
      const time = datePrecision(String(last.asOf)) ? null : String(last.asOf);
      return {
        status: 'same-day',
        statement,
        account: which,
        // Full account amounts, never at a share: the statement is the whole account's. A time comes with the zone
        // its day was read in, so the page names the same day the server matched.
        saved: { amount: last.amount, date: day, time, zone: time ? serverZone() : null },
      };
    },
    /** Do what the preview showed. Rows already stored are skipped, so a file can safely be imported twice. */
    commit(input) {
      ownData();
      const { file, used, rows, transactions, fileAccounts, mismatched } = build(input);
      sameCurrency(mismatched);
      if (!transactions.length) throw fail('Nothing to import from this file.');
      const overlap = input.keepOverlaps ? new Set() : overlaps(transactions);
      const chosen = transactions.filter(t => !overlap.has(t));
      const { added, skipped } = changes.around({ kind: 'import' }, () =>
        store.transaction(() => {
          if (!fileAccounts.length) remember(file, rows, input.accountId);
          return save(chosen);
        }),
      );
      categories.apply();
      if (file.needsMapping) remembered(file.headers, used);
      return { added, skipped: skipped + overlap.size };
    },
    /**
     * A new account from what the statement says (`accountName`, and `currency` when the file has none), with its
     * transactions, in one write: a failure leaves neither. The account the statement is linked to, if any (a second
     * press, another tab, an account made since), takes the rows instead and none is added; for a household member,
     * one they can't see refuses it rather than making a second.
     */
    async create(input) {
      ownData();
      const draft = proposed(input);
      const peek = readFile(input.name, input.text);
      if (unsupported(peek)) {
        throw fail(
          `This file’s amounts are in ${unsupported(peek)}, which Olvos can’t keep yet. Nothing was imported.`,
          409,
        );
      }
      const name = typeof input.accountName === 'string' ? input.accountName.trim() : '';
      if (!name || name.length > MAX_NAME) throw fail('Give the account a name.');
      const ahead = build({ ...input, accountId: NEW }, draft);
      if (ahead.fileAccounts.length) throw fail('This file has several accounts. Add them first, then import it.');
      if (!ahead.transactions.length) throw fail('Nothing to import from this file.');
      const generation = store.generation();
      const rate = await rateFor(draft.currency);
      // Erased or restored while the rate was asked for: what was deleted isn't brought back.
      if (generation !== store.generation()) throw fail('The workspace changed. Import the file again.', 409);
      const result = changes.around({ kind: 'import' }, () =>
        store.transaction(() => {
          ownData();
          const key = linkKey(ahead.file, ahead.rows);
          const found = linkedTo(key);
          if (found && !found.seen) {
            throw fail('This statement’s account belongs to someone else in the household. Nothing was saved.', 409);
          }
          const existing = found && store.accounts().accounts.find(a => a.id === found.id);
          const account = existing ?? { ...draft, id: randomUUID(), name, ...rate };
          if (!existing) store.saveAccounts({ accounts: [...store.accounts().accounts, account] });
          const { file, used, transactions, mismatched } = build({ ...input, accountId: account.id });
          sameCurrency(mismatched);
          const overlap = input.keepOverlaps ? new Set() : overlaps(transactions);
          if (existing) saveBalance(existing, nextBalance(file, existing, key));
          link(key, account.id);
          const { added, skipped } = save(transactions.filter(t => !overlap.has(t)));
          return {
            added,
            skipped: skipped + overlap.size,
            accountId: account.id,
            // Sent before, into the account it made then: nothing new, said rather than skipped in silence.
            ...(existing && !added ? { alreadyIn: existing.name } : {}),
            file,
            used,
          };
        }),
      );
      categories.apply();
      const { file, used, ...answer } = result;
      if (file.needsMapping) remembered(file.headers, used);
      return answer;
    },
  };
}
