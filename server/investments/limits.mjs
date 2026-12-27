// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved contribution allowances and their progress against covered account history.
import { randomUUID } from 'node:crypto';

import { currencies, minor } from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { contributionLimit, limitAmount, limitYear, validYearStart } from '../../shared/investments/limits.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';
import { completeCashPeriod } from '../storage/coverage.mjs';

const KEY = kept('contributionLimits', 'limits', holds('limits', 'id'));

export function createLimits(store, { history = () => null } = {}) {
  const saved = () => store.cache.get(KEY)?.limits ?? [];
  return {
    list({ rates = null, now = localDate() } = {}) {
      const { accounts } = store.accounts();
      const transactions = new Map(
        store.transactions
          .all()
          .filter(row => row.externalId)
          .map(row => [`${row.accountId}:${row.externalId}`, row]),
      );
      const linkedAccounts = new Set(saved().flatMap(limit => limit.accountIds));
      const activities = [];
      const coverage = new Map();
      for (const account of accounts) {
        if (!linkedAccounts.has(account.id)) continue;
        const details = history(account);
        coverage.set(account.id, details ? completeCashPeriod(details) : null);
        for (const row of details?.activities ?? []) {
          const transaction = transactions.get(`${account.id}:${row.externalId}`);
          activities.push({
            ...row,
            accountId: account.id,
            linkedTo: transaction?.linkedTo ?? row.linkedTo,
            refundOf: transaction?.refundOf ?? row.refundOf,
            category: transaction?.category ?? row.category,
          });
        }
      }
      return {
        limits: saved().map(limit => {
          const { yearFrom } = limitYear(limit.yearStart, now);
          const incompleteAccounts = limit.accountIds.filter(id => {
            const period = coverage.get(id);
            return !period?.from || period.from > yearFrom || !period.to || period.to < now;
          });
          return {
            ...limit,
            ...contributionLimit(limit, activities, {
              rates,
              now,
              accountIds: accounts.map(account => account.id),
              incomplete: incompleteAccounts.length > 0,
            }),
            incompleteAccounts,
          };
        }),
      };
    },
    save(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Enter a contribution limit.');
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80) {
        throw fail('Enter a name up to 80 characters.');
      }
      if (!Object.hasOwn(currencies, input.currency)) throw fail('Choose a supported currency.');
      let parsed;
      try {
        if (typeof input.amount !== 'string') throw Error();
        parsed = minor(input.amount, currencies[input.currency]);
        if (parsed <= 0n || parsed > 100000000000000n) throw Error();
      } catch {
        throw fail('Enter a positive limit amount within supported limits.');
      }
      const yearStart = input.yearStart ?? '01-01';
      if (!validYearStart(yearStart)) throw fail('Choose a valid yearly start date (not 29 February).');
      if (input.withdrawalsRestore !== undefined && typeof input.withdrawalsRestore !== 'boolean') {
        throw fail('Choose whether withdrawals restore room.');
      }
      const usable = new Set(
        store
          .accounts()
          .accounts.filter(account => account.kind !== 'Debt')
          .map(account => account.id),
      );
      if (
        !Array.isArray(input.accountIds) ||
        !input.accountIds.length ||
        input.accountIds.length > 500 ||
        input.accountIds.some(id => typeof id !== 'string' || !usable.has(id))
      ) {
        throw fail('Choose at least one account you own, not debts.');
      }
      const limits = saved();
      if (input.id !== undefined && (typeof input.id !== 'string' || !limits.some(limit => limit.id === input.id))) {
        throw fail('Contribution limit not found.', 404);
      }
      if (!input.id && limits.length >= 100) throw fail('Keep at most 100 contribution limits.');
      const limit = {
        id: input.id ?? randomUUID(),
        name: input.name.trim(),
        amount: limitAmount(parsed, input.currency),
        currency: input.currency,
        yearStart,
        accountIds: [...new Set(input.accountIds)],
        withdrawalsRestore: input.withdrawalsRestore ?? false,
      };
      store.cache.put(KEY, { limits: [...limits.filter(item => item.id !== limit.id), limit] });
      return limit;
    },
    remove({ id } = {}) {
      if (typeof id !== 'string' || !saved().some(limit => limit.id === id)) {
        throw fail('Contribution limit not found.', 404);
      }
      store.cache.put(KEY, { limits: saved().filter(limit => limit.id !== id) });
      return { removed: true };
    },
  };
}
