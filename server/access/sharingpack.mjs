// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A sharing pack: the parts someone chooses, for a period, to hand to a partner or an adviser. Built only from the
// read tools the API and MCP use (no credentials, no connection settings, no transaction lines), with what is unknown
// said beside it. Olvos sends it nowhere: the browser shows it, then saves exactly what it showed.
import { currencies, dateValid } from '../../shared/core/domain.mjs';
import { daysBetween } from '../../shared/core/period.mjs';
import { escapeRegExp } from '../../shared/core/text.mjs';
import { createReadTools } from '../assistant/readtools.mjs';
import { fail } from '../lib/errors.mjs';

export const PACK_PARTS = ['netWorth', 'accounts', 'debts', 'holdings', 'spending', 'bills', 'goals'];
const MAX_DAYS = 5 * 366;
const MAX_NOTE = 500;

/** The choices, checked: known parts only, a real period of at most five years, a short note. */
export function packOptions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Choose what the pack holds.');
  const parts = Array.isArray(input.parts) ? [...new Set(input.parts)] : [];
  if (!parts.length || parts.some(part => !PACK_PARTS.includes(part))) throw fail('Choose what the pack holds.');
  const { from, to } = input;
  if (!dateValid(from) || !dateValid(to) || from > to) throw fail('Choose a period that ends after it starts.');
  if (daysBetween(from, to) > MAX_DAYS) throw fail('Choose a period of at most five years.');
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > MAX_NOTE) throw fail(`Keep the note under ${MAX_NOTE} characters.`);
  if (typeof input.currency !== 'string') throw fail('Choose a currency.');
  if (!Object.hasOwn(currencies, input.currency)) throw fail('That currency is not one Olvos knows.');
  return { parts, from, to, note, currency: input.currency, hideNames: input.hideNames === true };
}

export function createSharingPack(store, tools = createReadTools(store)) {
  return {
    /** The pack as data; the page lays it out, and the file is that same layout. */
    build(input) {
      const options = packOptions(input);
      const { currency, from, to } = options;
      const call = (name, extra = {}) => tools.call(name, { currency, ...extra });
      const parts = new Set(options.parts);
      const unknown = new Set();
      const keep = answer => {
        for (const line of answer.unknown ?? []) unknown.add(line);
        return answer;
      };
      // Accounts are named, or numbered by kind when names are left out; the same label everywhere in the pack.
      const listed = parts.has('accounts') || parts.has('debts') || parts.has('holdings');
      const accounts = listed ? keep(call('accounts')).accounts : [];
      const institutions = new Map(store.accounts().accounts.map(a => [a.id, a.institution ?? null]));
      const label = new Map();
      const counted = new Map();
      for (const account of accounts) {
        const n = (counted.get(account.kind) ?? 0) + 1;
        counted.set(account.kind, n);
        label.set(account.id, options.hideNames ? { kind: account.kind, n } : { name: account.name });
      }
      const row = account => ({
        account: label.get(account.id),
        institution: options.hideNames ? null : institutions.get(account.id),
        kind: account.kind,
        currency: account.currency,
        balance: account.ownedBalance,
        share: account.ownershipPercent,
        value: account.reportingValue,
      });
      const pack = {
        made: new Date().toISOString(),
        from,
        to,
        currency,
        note: options.note,
        hideNames: options.hideNames,
        parts: options.parts,
      };
      if (parts.has('netWorth')) {
        const worth = keep(call('net_worth', { from, to }));
        pack.netWorth = {
          amount: worth.amount,
          asOf: worth.asOf,
          months: worth.months.map(m => ({ month: m.month, amount: m.amount, rebuilt: m.rebuilt })),
        };
      }
      if (parts.has('accounts')) pack.accounts = accounts.filter(a => a.kind !== 'Debt').map(row);
      if (parts.has('debts')) pack.debts = accounts.filter(a => a.kind === 'Debt').map(row);
      if (parts.has('holdings')) {
        const { holdings, knownTotal } = keep(call('holdings'));
        pack.holdings = {
          knownTotal,
          items: holdings.map(h => ({
            account: label.get(h.accountId) ?? null,
            name: h.name,
            symbol: h.symbol,
            assetClass: h.assetClass,
            value: h.value,
            percent: h.allocationPercent,
          })),
        };
      }
      if (parts.has('spending')) {
        const { categories } = keep(call('spending', { from, to }));
        pack.spending = categories
          .filter(c => c.amount === null || Number(c.amount) !== 0)
          .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
          .map(c => ({ category: c.category, amount: c.amount }));
      }
      if (parts.has('bills')) {
        const bills = keep(call('upcoming_bills'));
        pack.bills = {
          days: bills.days,
          total: bills.total,
          items: bills.items.map(b => ({
            name: b.name,
            date: b.date,
            amount: b.amount,
            currency: b.currency,
            value: b.reportingValue,
          })),
        };
      }
      if (parts.has('goals')) {
        pack.goals = keep(call('goals')).goals.map(g => ({
          name: g.name,
          currency: g.currency,
          target: g.target,
          amount: g.amount,
          status: g.status,
        }));
      }
      // The read tools name accounts by id in what they couldn't work out; the pack uses its own labels. An id can hold
      // any text, so the known ones are looked for (removed accounts live on in snapshots), the longest first.
      const removed = (store.cache.get('snapshots') ?? []).flatMap(snapshot => snapshot.accounts);
      const ids = [...new Set([...store.allAccounts().accounts, ...removed].map(account => account.id))]
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp);
      const mention = new RegExp(`account (${ids.join('|')})`, 'g');
      const named = line =>
        !ids.length
          ? line
          : line.replace(mention, (whole, id) => {
              const found = label.get(id);
              if (!found) return 'an account';
              return found.name ? `account “${found.name}”` : `${found.kind} account ${found.n}`;
            });
      pack.unknown = [...unknown].map(named);
      return pack;
    },
  };
}
