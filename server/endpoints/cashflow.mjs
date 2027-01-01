// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash flow: transactions, categories, review, recurring payments, budgets, events, forecasts and imports.
import { flowParts, usualParts } from '../../shared/app/explain.mjs';
import { metrics } from '../../shared/core/domain.mjs';
import { DAY, localDate, periodRange } from '../../shared/core/period.mjs';
import { asServer } from '../access/viewer.mjs';
import { renamedBy } from '../cashflow/categorization.mjs';
import { cashForecast, cashRunway, FORECAST_DAYS, payDays } from '../cashflow/forecast.mjs';
import { readableName } from '../cashflow/merchants.mjs';
import { withoutOneOffs } from '../cashflow/oneoffs.mjs';
import { owedBack } from '../cashflow/paybacks.mjs';
import { categoryChanges, categoryMonths, spendingPlaces } from '../cashflow/spending.mjs';
import { listFilter } from '../storage/transactions.mjs';

/** The page's own day when it is a day next to the server's: "today" is today where the person is. */
function nearToday(day) {
  const server = localDate();
  const near = typeof day === 'string' && Math.abs(Date.parse(day) - Date.parse(server)) <= DAY;
  return near && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : server;
}

/** @param {import('../services.mjs').Services} services */
export function cashflowEndpoints({
  autoCategory,
  handEntry,
  receipts,
  budgets,
  categories,
  events,
  latestRates,
  importer,
  inbox,
  changes,
  merchantPrefixes,
  pastRates,
  plannedTransfers,
  recurring,
  store,
}) {
  // A refund's purchase, wherever it is: a refund counts at the share of the account the purchase was on.
  const purchaseOf = id => store.transactions.get(id);
  return {
    get: {
      '/api/categories': () => categories.list(),
      '/api/categories/groups': () => categories.groups(),
      '/api/paybacks': () =>
        owedBack(
          store.transactions.all(),
          store.accounts().accounts,
          localDate(),
          asServer(() => store.transactions.all()).filter(t => t.refundOf),
        ),
    },
    post: {
      '/api/import/preview': input => importer.preview(input),
      '/api/import/compare': input => importer.compare(input),
      '/api/import/commit': input => importer.commit(input),
      '/api/import/create': input => importer.create(input),
      '/api/transactions': input => {
        // The same rows the export holds: hidden accounts left out, an exact category from a chart or a budget.
        const filter = listFilter(input, store.accounts().accounts);
        const size = Math.min(200, Math.max(10, Number(input.pageSize) || 50));
        const total = store.transactions.count(filter);
        const pages = Math.max(1, Math.ceil(total / size));
        const page = Math.min(Math.max(0, Number(input.page) || 0), pages - 1);
        const rows = store.transactions.query(filter, { limit: size, offset: page * size });
        // A readable merchant name beside the bank's own text, which stays as it was (search, details, exports).
        const prefixes = merchantPrefixes();
        const renaming = categories.rules().filter(rule => rule.rename);
        return {
          total,
          page,
          pages,
          rows: rows.map(t => {
            const merchant = (renaming.length && renamedBy(t, renaming)) || readableName(t, prefixes.get(t.accountId));
            return merchant && merchant !== t.description ? { ...t, merchant } : t;
          }),
        };
      },
      '/api/cashflow': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const accountIds = input.accountId ? [input.accountId] : undefined;
        const transactions = store.transactions.inRange({
          from: input.from || undefined,
          to: input.to || undefined,
          accountIds,
        });
        const { transactions: _, ...summary } = metrics(
          { ...meta, transactions },
          { start: input.from || '', end: input.to || '' },
          {
            currency: input.currency || 'EUR',
            rates,
            ratesOn: await pastRates(input.currency || 'EUR'),
            purchaseOf,
            leaveOut: true,
          },
        );
        const { unconvertedContributions, ...figures } = summary;
        return {
          ...figures,
          // One note for every payment left out, whichever figure it would have been in.
          unconverted: summary.unconverted + unconvertedContributions,
          count: transactions.length,
          uncategorized: categories.openCount(),
          matches: categories.matches().count,
          oneOffs: categories.oneOffs({ currency: input.currency || 'EUR', rates }).count,
          toReview: categories.review({ currency: input.currency || 'EUR', rates }).count,
          oneOffsDecided: store.transactions.all().filter(t => t.reviewed).length,
        };
      },
      // What Money in, out and Kept are made of: account by account, and what stays out of them.
      '/api/cashflow/explain': async input => {
        const meta = store.accounts();
        const currency = input.currency || 'EUR';
        const accountIds = input.accountId ? [input.accountId] : undefined;
        const transactions = store.transactions.inRange({
          from: input.from || undefined,
          to: input.to || undefined,
          accountIds,
        });
        const options = {
          currency,
          rates: await latestRates(),
          ratesOn: await pastRates(currency),
          purchaseOf,
        };
        const spans = store.transactions.spans();
        const answer = flowParts(
          { ...meta, transactions },
          { start: input.from || '', end: input.to || '' },
          options,
          spans,
        );
        // The months the page's "against usual" averages, so each account says what it usually is.
        const months = [
          ...new Set(
            (Array.isArray(input.usual) ? input.usual : []).filter(
              m => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && `${m}-01` < (input.from || ''),
            ),
          ),
        ].slice(0, 3);
        if (!months.length) return answer;
        const before = store.transactions.inRange({
          from: `${[...months].sort()[0]}-01`,
          to: input.from || undefined,
          accountIds,
        });
        const usual = usualParts(months, month => {
          const range = periodRange('month', `${month}-01`);
          return flowParts({ ...meta, transactions: before }, range, options);
        });
        return { ...answer, usual };
      },
      // Income and spending per calendar month (default: the last 12, ending with the current month).
      '/api/cashflow/months': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const count = Math.min(36, Math.max(1, Number(input.months) || 12));
        const end = new Date();
        const months = Array.from({ length: count }, (_, i) => {
          const d = new Date(end.getFullYear(), end.getMonth() - (count - 1 - i), 1);
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        });
        const ratesOn = await pastRates(input.currency || 'EUR');
        const accountIds = input.accountId ? [input.accountId] : undefined;
        const transactions = store.transactions.inRange({ from: `${months[0]}-01`, accountIds });
        return months.map(month => {
          // Months feed averages (Planning, the savings trend, the month's pace): a month with a payment no rate
          // converts is unknown on its own, with how many, so the others stay usable and it never reads as smaller.
          const options = { currency: input.currency || 'EUR', rates, ratesOn, purchaseOf, leaveOut: true };
          const all = metrics({ ...meta, transactions }, month, options);
          // Without one-offs: what averages such as Planning's should use.
          const usual = metrics({ ...meta, transactions: withoutOneOffs(transactions) }, month, options);
          const unconverted = all.unconverted ?? 0;
          const known = value => (unconverted ? null : value);
          return {
            month,
            income: known(all.income),
            spending: known(all.spending),
            usualIncome: known(usual.income),
            usualSpending: known(usual.spending),
            pending: all.pending,
            ...(unconverted ? { unconverted } : {}),
          };
        });
      },
      // Spending insights for Cash flow: recurring payments (all history) and categories against usual.
      '/api/spending': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const accountIds = input.accountId ? [input.accountId] : undefined;
        const currency = input.currency || 'EUR';
        const all = store.transactions.inRange({ accountIds });
        const today = nearToday(input.today);
        const to = input.to || today;
        const from = input.from || `${to.slice(0, 7)}-01`;
        return {
          recurring: recurring.current({
            transactions: all,
            accounts: meta.accounts,
            currency,
            rates,
            today,
            manual: !input.accountId,
          }),
          changes: categoryChanges(all, meta.accounts, { from, to, currency, rates, today, purchaseOf }),
        };
      },
      // Where the money went, for the spending map: by country and by point, as sources placed it.
      '/api/spending/places': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const today = nearToday(input.today);
        const day = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
        const to = day(input.to) ?? today;
        const from = day(input.from) ?? `${to.slice(0, 7)}-01`;
        return spendingPlaces(
          store.transactions.inRange({ from, to, accountIds: input.accountId ? [input.accountId] : undefined }),
          meta.accounts,
          { from, to, currency: input.currency || 'EUR', rates, purchaseOf },
        );
      },
      // Each big category's spending month by month, for trends: the last 12 months, this one so far.
      '/api/spending/months': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const accountIds = input.accountId ? [input.accountId] : undefined;
        const today = nearToday(input.today);
        const transactions = store.transactions.inRange({ from: `${Number(today.slice(0, 4)) - 2}-01-01`, accountIds });
        return categoryMonths(transactions, meta.accounts, {
          currency: input.currency || 'EUR',
          rates,
          today,
          purchaseOf,
        });
      },
      '/api/recurring': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const currency = input.currency || 'EUR';
        const today = nearToday(input.today);
        return recurring.current({
          transactions: store.transactions.all(),
          accounts: meta.accounts,
          currency,
          rates,
          today,
        });
      },
      '/api/forecast': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const currency = input.currency || 'EUR';
        const today = nearToday(input.today);
        const transactions = store.transactions.all();
        const items = recurring.current({ transactions, accounts: meta.accounts, currency, rates, today });
        const days = FORECAST_DAYS.includes(input.days) ? input.days : FORECAST_DAYS[0];
        return cashForecast({
          meta,
          transactions,
          recurring: items,
          corrections: recurring.saved(),
          planned: plannedTransfers.prune({ today }),
          currency,
          rates,
          today,
          days,
        });
      },
      '/api/paydays': async input => {
        const rates = await latestRates();
        return payDays({
          meta: store.accounts(),
          transactions: store.transactions.all(),
          corrections: recurring.saved(),
          currency: input.currency || 'EUR',
          rates,
          today: nearToday(input.today),
        });
      },
      '/api/runway': async input => {
        const meta = store.accounts();
        const rates = await latestRates();
        const currency = input.currency || 'EUR';
        const today = nearToday(input.today);
        const transactions = store.transactions.all();
        const items = recurring.current({ transactions, accounts: meta.accounts, currency, rates, today });
        const runway = cashRunway({ meta, transactions, recurring: items, currency, rates, today });
        // No cash is known, only that some isn't: that is no answer, never "0 months".
        return runway?.lacks.cash && runway.cash <= 0 ? null : runway;
      },
      '/api/recurring/edit': input => recurring.edit(input),
      '/api/recurring/add': input => recurring.add(input),
      '/api/recurring/remove': input => recurring.remove(input),
      '/api/recurring/candidates': async input => {
        const rates = await latestRates();
        const { accounts } = store.accounts();
        return recurring.candidates({
          id: input.id,
          transactions: store.transactions.all(),
          accounts,
          rates,
          today: nearToday(input.today),
        });
      },
      '/api/recurring/link': input =>
        recurring.link({
          id: input.id,
          transactionId: input.transactionId,
          paid: input.paid === true,
          transactions: store.transactions.all(),
          accounts: store.accounts().accounts,
          today: nearToday(input.today),
        }),
      '/api/categories': () => categories.list(),
      '/api/categories/rules': input => categories.saveRules(input.rules),
      '/api/categories/rules/preview': async input =>
        categories.previewRule(input.rule, {
          currency: input.currency || 'EUR',
          rates: await latestRates(),
        }),
      '/api/categories/unnamed': input => categories.unnamedDefault(input),
      '/api/transactions/category': input => categories.set(input),
      '/api/transactions/add': input => handEntry.add(input),
      '/api/transactions/change': input => handEntry.change(input),
      '/api/transactions/remove': input => handEntry.remove(input),
      '/api/transactions/hand-accounts': () => ({ accounts: handEntry.accounts() }),
      '/api/receipts': () => receipts.status(),
      '/api/receipts/allow': input => receipts.setEnabled(input?.enabled === true, input?.shown),
      '/api/receipts/read': input => receipts.read(input),
      '/api/transactions/category/reset': input => categories.reset(input),
      '/api/transactions/details': input => categories.details(input),
      '/api/transactions/payback': input => categories.payBack(input),
      '/api/transactions/payback/remove': input => categories.unpayBack(input),
      '/api/transactions/payback/options': input => categories.payBackOptions(input),
      '/api/categories/similar': input => categories.similar(input),
      '/api/categories/groups': () => categories.groups(),
      // Sorting with the person's AI provider: whether it is on and when it last ran, the switch, and "sort now".
      '/api/categories/auto': () => autoCategory.status(),
      '/api/categories/auto/enable': input => autoCategory.setEnabled(input?.enabled === true, input?.destination),
      '/api/categories/auto/run': async () => ({
        ...(await autoCategory.run({ force: true })),
        ...autoCategory.status(),
      }),
      '/api/categories/auto/forget': () => autoCategory.forget(),
      '/api/categories/rule': input => categories.rule(input),
      '/api/categories/unrule': input => categories.unrule(input),
      '/api/oneoffs': async input =>
        categories.oneOffs({ currency: input.currency || 'EUR', rates: await latestRates() }),
      '/api/oneoffs/decide': input => categories.decideOneOff(input),
      '/api/review': async input =>
        categories.review({ currency: input.currency || 'EUR', rates: await latestRates() }),
      '/api/inbox': input => inbox.list({ currency: input.currency || 'EUR' }),
      '/api/inbox/respond': ({ currency, ...input }) => inbox.respond(input, { currency: currency || 'EUR' }),
      '/api/changes': input => changes.list({ limit: Number(input.limit) || 50 }),
      '/api/changes/seen': () => changes.markSeen(),
      '/api/review/confirm': input => categories.confirm(input),
      '/api/review/confirm-all': input => categories.confirmAll(input),
      '/api/review/restore': input => categories.restoreConfirmed(input),
      '/api/matches': () => categories.matches(),
      '/api/matches/confirm': input => categories.confirmMatch(input),
      '/api/matches/undo': input => categories.undoMatch(input),
      '/api/matches/dismiss': input => categories.dismissMatch(input),
      '/api/budgets': async input => {
        const rates = await latestRates();
        return budgets.status({ month: input.month, currency: input.currency || 'EUR', rates });
      },
      '/api/budgets/save': input => budgets.save(input),
      '/api/events': async input => events.list({ currency: input.currency || 'EUR', rates: await latestRates() }),
      '/api/events/save': input => events.save(input),
      '/api/events/remove': input => events.remove(input),
    },
  };
}
