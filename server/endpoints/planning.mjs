// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning: the profile, projections, scenarios, life events, the monthly plan, goals, the timeline and the month review.

/** @param {import('../services.mjs').Services} services */
export function planningEndpoints({
  latestRates,
  goals,
  lifeEvents,
  marketYears,
  monthReview,
  monthlyPlan,
  plannedTransfers,
  planningProfile,
  planningScenarios,
  decisions,
  projection,
  timelineNotes,
}) {
  return {
    get: {
      '/api/planning/profile': () => planningProfile.get(),
      '/api/planning/scenarios': () => planningScenarios.list(),
      '/api/decisions': () => decisions.list(),
      '/api/timeline/notes': () => timelineNotes.list(),
      '/api/planning/projection': () => projection.get(),
      '/api/planning/events': () => lifeEvents.get(),
      // Past markets' yearly real returns, for historical sequences (read once by this server, then kept).
      '/api/planning/past-markets': () => marketYears.get(),
    },
    post: {
      '/api/planning/profile': input => planningProfile.save(input),
      '/api/timeline/notes/save': input => timelineNotes.save(input),
      '/api/review/month': input => monthReview.get(input),
      '/api/review/month/close': input => monthReview.close(input),
      '/api/review/month/reopen': input => monthReview.reopen(input),
      '/api/timeline/notes/remove': input => timelineNotes.remove(input),
      '/api/transfers/planned/save': input => plannedTransfers.save(input),
      '/api/transfers/planned/remove': input => plannedTransfers.remove(input),
      '/api/planning/scenarios/save': input => planningScenarios.save(input),
      '/api/decisions/create': input => decisions.create(input),
      '/api/decisions/save': input => decisions.save(input),
      '/api/decisions/rebase': input => decisions.rebase(input),
      '/api/decisions/reviewed': input => decisions.reviewed(input),
      '/api/decisions/remove': input => decisions.remove(input),
      '/api/planning/scenarios/remove': input => planningScenarios.remove(input),
      '/api/planning/projection/save': input => projection.save(input),
      '/api/planning/projection/clear': () => projection.clear(),
      '/api/planning/events/save': input => lifeEvents.save(input),
      '/api/planning/events/remove': input => lifeEvents.remove(input),
      '/api/goals': async () => goals.list({ rates: await latestRates() }),
      '/api/goals/save': async input => goals.save(input, { rates: await latestRates() }),
      '/api/goals/remove': input => goals.remove(input),
      '/api/goals/likely': input => goals.likelyAccounts(input),
      '/api/goals/move': input => goals.move(input),
      '/api/goals/restore': input => goals.restore(input),
      '/api/plan': async input => monthlyPlan.status({ currency: input.currency || 'EUR', rates: await latestRates() }),
      '/api/plan/save': input => monthlyPlan.save(input),
      '/api/plan/actual': input => monthlyPlan.actual(input),
      '/api/plan/followed': input => monthlyPlan.followed(input),
      '/api/plan/log': input => monthlyPlan.log(input),
      '/api/plan/record': input => monthlyPlan.record(input),
    },
  };
}
