// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings and the household: the workspace, preferences, people, alerts, notifications, backups and erasing.
import { PREFERENCES_KEY, preferencesProblem } from '../../shared/app/preferences.mjs';
import { removePerson } from '../access/household.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { fail, outdated } from '../lib/errors.mjs';

/** @param {import('../services.mjs').Services} services */
export function settingsEndpoints({
  agreement,
  alerts,
  analytics,
  auth,
  backups,
  beneficiaries,
  checkRestoredReturn,
  dataHealth,
  fx,
  latestRates,
  logger,
  notifications,
  passwordSignIn,
  publicSettings,
  reads,
  saveSettings,
  scheduled,
  settings,
  sources,
  store,
  updates,
  valuations,
  workspace,
  workspaceEdits,
}) {
  return {
    get: {
      '/api/workspace': workspace,
      '/api/workspace/rows': query => ({
        rows: workspaceEdits.rows(query.getAll('account')),
        accounts: workspaceEdits.accounts(),
      }),
      '/api/fx': () => fx.latest(),
      // Opening Settings is also when a daily look for a newer release happens, if it's turned on.
      '/api/settings': () => (void updates.check()?.catch(() => {}), publicSettings()),
      '/api/reconciliation': () => analytics.reconciliation(),
      '/api/health/data': query => dataHealth.get({ currency: query.get('currency') || 'EUR' }),
      '/api/alerts': () => alerts.list(),
      '/api/alerts/settings': () => alerts.settings(),
      '/api/notifications/settings': () => notifications.settings(),
      // Who can read the signed-in person's summary if something happens to them (docs/beneficiaries.md).
      '/api/beneficiaries': () => beneficiaries.settings(),
      '/api/beneficiaries/waiting': () => ({ waiting: beneficiaries.waiting() }),
      '/api/preferences': () => ({
        values: store.cache.get(PREFERENCES_KEY)?.values ?? null,
        data: store.dataId(),
      }),
      // The household's log is the admin's; a member sees their own sign-ins and what they did.
      '/api/activity': () => {
        const viewer = currentViewer();
        const name = viewer?.role === 'member' ? auth.people.get(viewer.id)?.name : null;
        const entries = store.activity.list(200);
        return {
          // By who they are; entries from before that was kept, by name.
          entries:
            viewer?.role === 'member'
              ? entries.filter(e => (e.personId ? e.personId === viewer.id : name && e.person === name))
              : entries,
        };
      },
    },
    post: {
      '/api/workspace/undo': input => {
        workspaceEdits.undo(input.token);
        return workspace();
      },
      // A page or app from before accounts were saved as changes posts the whole list it knew, or a whole document:
      // either would take what it didn't know about with it, so nothing is saved.
      '/api/workspace': () => {
        throw outdated();
      },
      '/api/workspace/change': input => {
        const undoToken = workspaceEdits.change(input);
        return { ...workspace(), ...(undoToken ? { undoToken } : {}) };
      },
      '/api/workspace/reset': input => {
        const undoToken = workspaceEdits.reset(input);
        reads.clear();
        return { ...workspace(), ...(undoToken ? { undoToken } : {}) };
      },
      '/api/workspace/replace': input => {
        workspaceEdits.replace(input);
        return workspace();
      },
      '/api/workspace/sample/leave': input => {
        workspaceEdits.leaveSample(input);
        reads.clear();
        return workspace();
      },
      '/api/workspace/sample/load': () => {
        workspaceEdits.loadSample();
        reads.clear();
        return workspace();
      },
      '/api/valuations/save': input => {
        valuations.save(input);
        return { workspace: workspace() };
      },
      '/api/valuations/delete': input => {
        valuations.remove(input);
        return { workspace: workspace() };
      },
      '/api/settings': input => saveSettings(input),
      // The interface choices that follow a person between devices (shared/app/preferences.mjs); each person keeps their own.
      '/api/preferences': input => {
        store.sameData(input.data);
        // `changes` holds only what was chosen, so a device with an older copy never undoes another's choice; `values`,
        // as earlier apps send, is the whole set.
        const problem = preferencesProblem(input.changes ?? input.values);
        if (problem) throw fail(problem);
        const values = input.changes ? { ...store.cache.get(PREFERENCES_KEY)?.values, ...input.changes } : input.values;
        store.cache.put(PREFERENCES_KEY, { values, savedAt: new Date().toISOString() });
        return { values };
      },
      '/api/alerts/settings': input => alerts.save(input),
      '/api/notifications/settings': input => notifications.save(input),
      '/api/beneficiaries/save': input => beneficiaries.save(input),
      '/api/beneficiaries/kit/checked': () => beneficiaries.checkKit(),
      '/api/beneficiaries/add': input => beneficiaries.add(input),
      '/api/beneficiaries/change': input => beneficiaries.change(input),
      '/api/beneficiaries/renew': input => beneficiaries.renew(input),
      '/api/beneficiaries/remove': input => beneficiaries.remove(input),
      '/api/beneficiaries/stop': () => beneficiaries.stop(),
      '/api/notifications/test': input => notifications.test(input),
      '/api/alerts/respond': input => alerts.respond(input),
      '/api/backups/export': input => backups.export(input),
      '/api/backups/inspect': input => backups.inspect(input),
      '/api/backups/restore': async (input, req) => {
        const { redirectUrl } = settings();
        const result = await backups.restore(input);
        checkRestoredReturn(req, redirectUrl);
        sources.rebuildManualPrices?.();
        workspaceEdits.clear();
        return result;
      },
      '/api/backups/now': async () => {
        await scheduled.run({ force: true });
        return scheduled.status();
      },
      '/api/backups/latest': () => {
        const latest = scheduled.latest();
        if (!latest) throw fail('No scheduled backup is saved yet.', 404);
        return latest;
      },
      '/api/household/add': input => {
        if (!passwordSignIn) {
          throw fail('Members sign in with their own password, so password sign-in must be on.');
        }
        return auth.people.add(input);
      },
      '/api/household/reinvite': input => auth.people.reinvite(input),
      '/api/agreement': async input => agreement.get({ ...input, rates: await latestRates() }),
      '/api/agreement/propose': async input => agreement.propose({ ...input, rates: await latestRates() }),
      '/api/agreement/answer': async input => agreement.answer({ ...input, rates: await latestRates() }),
      '/api/household/remove': input => removePerson({ agreement, auth, beneficiaries, store }, input),
      '/api/erase': input => {
        if (input.confirm !== 'ERASE') {
          throw fail('Type ERASE to confirm. Nothing was deleted.');
        }
        store.erase();
        reads.clear();
        workspaceEdits.clear();
        try {
          scheduled.removeAll();
        } catch {
          throw fail(
            'Your data is erased, but saved backups in the backup folder could not be deleted. Remove them by hand.',
            500,
          );
        }
        logger.warn('data_erased');
        return { erased: true };
      },
    },
  };
}
