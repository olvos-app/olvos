// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reports and exports.
import { createSharingPack } from '../access/sharingpack.mjs';
import { buildReport, moneyFlow, yearInReview } from '../cashflow/reports.mjs';
import { fullExport, taxCsv, transactionsCsv } from '../storage/export.mjs';
import { listFilter } from '../storage/transactions.mjs';

/** @param {import('../services.mjs').Services} services */
export function reportsEndpoints({ latestRates, pastRates, readTools, reports, snapshots, store, tax }) {
  const pack = createSharingPack(store, readTools);
  return {
    get: {
      '/api/reports/tax': query =>
        tax.report({
          ...(query.has('year')
            ? {
                year: /^\d{4}$/.test(query.get('year')) ? Number(query.get('year')) : null,
              }
            : {}),
          currency: query.get('currency') ?? 'EUR',
        }),
    },
    post: {
      '/api/export/transactions': input => {
        const { accounts } = store.accounts();
        const filter = listFilter(input, accounts);
        return { csv: transactionsCsv(store.transactions.inRange(filter), accounts) };
      },
      '/api/export/all': () => fullExport(store),
      '/api/reports/tax': input => tax.report(input),
      '/api/reports/tax/settings': input => tax.save(input),
      '/api/export/tax': async input => ({ csv: taxCsv(await tax.report(input)) }),
      '/api/export/pack': input => pack.build(input),
      '/api/reports/run': async input => {
        const rates = await latestRates();
        return buildReport(store.transactions.all(), store.accounts().accounts, {
          ...input,
          currency: input.currency || 'EUR',
          rates,
          ratesOn: await pastRates(input.currency || 'EUR'),
        });
      },
      '/api/reports/flow': async input => {
        const rates = await latestRates();
        return moneyFlow(store.transactions.all(), store.accounts().accounts, {
          from: input.from,
          to: input.to,
          currency: input.currency || 'EUR',
          rates,
          ratesOn: await pastRates(input.currency || 'EUR'),
        });
      },
      '/api/reports/year': async input => {
        const rates = await latestRates();
        return yearInReview(store.transactions.all(), store.accounts().accounts, {
          year: input.year,
          currency: input.currency || 'EUR',
          rates,
          ratesOn: await pastRates(input.currency || 'EUR'),
        });
      },
      '/api/reports/months': async input => {
        const rates = await latestRates();
        return snapshots.months({
          currency: input.currency || 'EUR',
          rates,
          ratesOn: await pastRates(input.currency || 'EUR'),
        });
      },
      '/api/reports/saved': () => reports.saved(),
      '/api/reports/save': input => reports.save(input),
      '/api/reports/delete': input => reports.remove(input),
    },
  };
}
