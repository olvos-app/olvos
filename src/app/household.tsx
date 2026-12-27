// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The household for the admin: its people (for choosing owners) and the admin's view (everyone, or only their own).
// Members see their own and joint accounts; the server decides that.
import '../i18n/text/accounts';

import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { Segmented } from '../components/ui/ui';
import {
  getHousehold,
  getHouseholdView,
  type HouseholdPerson,
  type HouseholdView,
  onHouseholdView,
  setHouseholdView,
} from '../lib/api';
import { useAuth } from './auth';
import { useData } from './data';

/** The household's people when the admin is signed in and there is more than one person; otherwise null. */
export function useHouseholdPeople(): HouseholdPerson[] | null {
  const { status } = useAuth();
  const admin = status.enabled && status.person?.role === 'admin';
  const [people, setPeople] = useState<HouseholdPerson[] | null>(null);
  useEffect(() => {
    if (!admin) return;
    let live = true;
    getHousehold()
      .then(found => live && setPeople(found.people.length > 1 ? found.people : null))
      .catch(() => live && setPeople(null));
    return () => {
      live = false;
    };
  }, [admin]);
  return admin ? people : null;
}

/** The admin's current view, shared by the switch and the notice; changing it reloads every figure. */
function useHouseholdView(): [HouseholdView, (view: HouseholdView) => void] {
  const view = useSyncExternalStore(onHouseholdView, getHouseholdView);
  const { reload } = useData();
  return [
    view,
    next => {
      const before = getHouseholdView();
      setHouseholdView(next);
      // The figures follow when the new read arrives; if it fails, the view goes back to the one still shown.
      void reload().then(read => {
        if (!read && getHouseholdView() === next) {
          setHouseholdView(before);
          void reload();
        }
      });
    },
  ];
}

/** The admin's switch between the whole household and their own part. Nothing when there's no one else. */
export function HouseholdViewSwitch() {
  const people = useHouseholdPeople();
  const { t } = useTranslation('accounts');
  const [view, setView] = useHouseholdView();
  if (!people) return null;
  return (
    <Segmented<HouseholdView>
      label={t('owners.view')}
      value={view}
      onChange={setView}
      options={[
        { value: 'household', label: t('owners.household') },
        { value: 'me', label: t('owners.me') },
      ]}
    />
  );
}

/** "Sam", "Joint with Sam", or nothing for the admin's own account: who owns an account, for its row in a list. */
export function ownersLabel(
  owners: Record<string, number> | undefined,
  people: HouseholdPerson[] | null,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null {
  if (!owners || !people) return null;
  const entries = Object.entries(owners);
  const name = (id: string) => people.find(p => p.id === id)?.name ?? t('owners.admin');
  if (entries.length === 1) {
    const [id, part] = entries[0];
    if (id === 'admin' && part >= 100) return null;
    return part >= 100 ? name(id) : t('owners.partOf', { name: name(id), share: part });
  }
  // The admin reads it: "Joint with Sam" when they own part, or the owners' names when they don't.
  const others = entries.filter(([id]) => id !== 'admin').map(([id]) => name(id));
  return owners.admin ? t('owners.joint', { names: others.join(', ') }) : others.join(', ');
}

/** The switch as a row of the display choices (the sidebar's menu, or a phone's More), named like the other rows there. */
export function HouseholdViewRow({ icon }: { icon?: ReactNode }) {
  const people = useHouseholdPeople();
  const { t } = useTranslation('accounts');
  if (!people) return null;
  return (
    <div className="option-row">
      {icon}
      <span>{t('owners.view')}</span>
      <HouseholdViewSwitch />
    </div>
  );
}

/** While the admin looks at only their own part, a line at the top says so, with the way back to the household. */
export function HouseholdViewNotice() {
  const people = useHouseholdPeople();
  const { t } = useTranslation('accounts');
  const [, setView] = useHouseholdView();
  // What the figures on screen describe: the view they were read for, not one still being read.
  const { shownView } = useData();
  if (!people || shownView !== 'me') return null;
  return (
    <div className="view-notice" role="note">
      <span className="grow">{t('owners.mineNotice')}</span>
      <button className="text-button" onClick={() => setView('household')}>
        {t('owners.showHousehold')}
      </button>
    </div>
  );
}
