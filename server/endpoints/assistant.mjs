// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The assistant: providers, models, conversations and answers.
import { refuse } from '../lib/errors.mjs';

/** @param {import('../services.mjs').Services} services */
export function assistantEndpoints({ assistant, categories, goals, latestRates, signalChat }) {
  return {
    get: {},
    post: {
      // The AI assistant: your own provider, read-only tools, conversations kept on this server.
      '/api/assistant/providers': () => assistant.providers(),
      '/api/assistant/models': input => assistant.models(input),
      '/api/assistant/configure': input => assistant.configure(input),
      '/api/assistant/threads': () => assistant.threads(),
      '/api/assistant/thread': input => assistant.thread(input),
      '/api/assistant/thread/rename': input => assistant.rename(input),
      '/api/assistant/thread/remove': input => assistant.remove(input),
      '/api/assistant/thread/restore': input => assistant.restore(input),
      '/api/assistant/ask': input => assistant.ask(input),
      // Asking from Signal: whether it is set up (in the environment) and on.
      '/api/assistant/signal': () => signalChat.settings(),
      '/api/assistant/signal/enable': input => signalChat.setEnabled(input),
      // Apply makes the change here, through the same rule and goal code as the app's forms, and records it at once.
      '/api/assistant/proposal': async input => {
        const rates = input?.status === 'applied' ? await latestRates() : undefined;
        return assistant.decide(input, p => {
          if (p.kind === 'rule') {
            const done = categories.rule({ match: p.match, category: p.category });
            return {
              updated: done.updated,
              undo: done.rule ? { replaced: done.replaced, fell: done.fell } : { ids: done.ids },
            };
          }
          // Only what the card showed is linked: nothing when it showed nothing (or wasn't asked), and asked again when
          // the account it would follow now differs.
          const shown = Array.isArray(input?.accounts) ? input.accounts.map(String) : [];
          const likely = shown.length ? goals.likelyAccounts({ currency: p.currency }).accountIds : [];
          if ([...shown].sort().join('\n') !== [...likely].sort().join('\n')) {
            throw refuse(
              'The account this goal would follow has changed. Check it and apply again.',
              'account-changed',
            );
          }
          const goal = {
            name: p.name,
            target: p.target,
            currency: p.currency,
            date: p.date,
            // The account it most likely saves in, as the card showed before Apply; none, the amount by hand.
            accountIds: shown,
            saved: '0',
          };
          // Undo removes it only while it is still as made.
          return { goalId: goals.save(goal, { rates }).id, undo: { accountIds: goal.accountIds } };
        });
      },
      // Undo: the rule goes (what it replaced comes back) or the member's sorting is taken back; the goal goes, unless
      // it was changed since.
      '/api/assistant/proposal/undo': input =>
        assistant.undo(input, p => {
          if (p.kind === 'rule') return categories.unrule({ match: p.match, category: p.category, ...p.undo });
          if (p.goalId) {
            const as = { name: p.name, target: p.target, currency: p.currency, date: p.date, saved: '0' };
            goals.unmake({ id: p.goalId, as: { ...as, accountIds: p.undo?.accountIds ?? [] } });
          }
          return { updated: 0 };
        }),
    },
  };
}
