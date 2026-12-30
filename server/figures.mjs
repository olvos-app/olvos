// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The services that work out figures from what is saved, wired to each other in one place: the app's endpoints and the
// read tools (readtools.mjs) answer from the same ones. None of them asks a provider.
import { localDate } from '../shared/core/period.mjs';
import { createNetWorthChanges } from './accounts/networthchanges.mjs';
import { createSnapshots } from './accounts/snapshots.mjs';
import { createBudgets } from './cashflow/budgets.mjs';
import { createEvents } from './cashflow/events.mjs';
import { createPlannedTransfers } from './cashflow/plannedtransfers.mjs';
import { createRecurring } from './cashflow/recurring.mjs';
import { createAllocation } from './investments/allocation.mjs';
import { createAnalytics } from './investments/analytics.mjs';
import { heldOverlap } from './investments/fundoverlap.mjs';
import { createLimits } from './investments/limits.mjs';
import { createProviderFacts } from './investments/providerfacts.mjs';
import { createGoals } from './planning/goals.mjs';
import { createMonthlyPlan } from './planning/monthlyplan.mjs';

/** @typedef {ReturnType<typeof createFigures>} Figures */

/** `deposits`: how an account's source dates its deposits (depositRoute), for the plan's checks. */
export function createFigures(store, { deposits = undefined } = {}) {
  const analytics = createAnalytics(store);
  const recurring = createRecurring(store);
  // A budget knows the month's bills, so what is still to be paid counts.
  const bills = ({ currency, rates }) => {
    const today = localDate();
    const { accounts } = store.accounts();
    const found = recurring.current({ transactions: store.transactions.all(), accounts, currency, rates, today });
    return { ids: new Set(found.items.flatMap(item => item.ids ?? [])), monthly: found.monthly };
  };
  const history = analytics.fundingHistory;
  return {
    analytics,
    recurring,
    budgets: createBudgets(store, bills, { history }),
    goals: createGoals(store),
    limits: createLimits(store, { history }),
    snapshots: createSnapshots(store, range => analytics.fullSeries(range)),
    events: createEvents(store),
    allocation: createAllocation(store),
    // Only what is kept is read here: looking fund contents up is the server's own job (services.mjs).
    fundOverlap: () => heldOverlap(analytics, createProviderFacts(store, { enabled: () => false })),
    plannedTransfers: createPlannedTransfers(store),
    netWorthChanges: createNetWorthChanges(store, analytics),
    monthlyPlan: createMonthlyPlan(store, { history, deposits }),
  };
}
