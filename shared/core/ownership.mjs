// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Household ownership: `owners` maps person ids to percent shares totalling at most 100 (the rest is outside the
// household). Without `owners`, an account is the admin's at its `share`, or whole.

export const ADMIN_ID = 'admin';
const EPSILON = 1e-9;

/** The owners of an account as { personId: percent }. */
export function ownersOf(account) {
  if (account.owners && Object.keys(account.owners).length) return account.owners;
  return { [ADMIN_ID]: account.share ?? 100 };
}

/** Whether the account is this person's alone, all of it. */
export function ownedOnlyBy(account, personId) {
  const entries = Object.entries(ownersOf(account));
  return entries.length === 1 && entries[0][0] === personId && entries[0][1] === 100;
}

/** The household's share of an account in percent: the parts of everyone who owns it, added up. */
export function householdShare(account) {
  return Object.values(ownersOf(account)).reduce((sum, part) => sum + part, 0);
}

/** A problem with an account's owners as a message, or null when they're fine. */
export function ownersProblem(owners, people = null) {
  if (owners === undefined) return null;
  if (!owners || typeof owners !== 'object' || Array.isArray(owners)) return 'List who owns this account.';
  const entries = Object.entries(owners);
  if (!entries.length) return 'Someone in the household has to own this account.';
  for (const [id, part] of entries) {
    if (typeof id !== 'string' || !id || id.length > 64) return 'Choose people from the household.';
    if (people && !people.includes(id)) return 'Choose people from the household.';
    if (!(typeof part === 'number' && Number.isFinite(part) && part > 0 && part <= 100)) {
      return 'Each share is a percentage above 0 and at most 100.';
    }
  }
  if (entries.reduce((sum, [, part]) => sum + part, 0) > 100 + EPSILON) return 'The shares add up to more than 100%.';
  return null;
}

/** The percent of an account a viewer counts (0 when unseen); `mode` 'me' or 'household' (the admin's view). */
export function viewerShare(account, viewer) {
  if (!viewer) return householdShare(account);
  const owners = ownersOf(account);
  if (viewer.mode === 'household' && viewer.role === 'admin') return householdShare(account);
  return owners[viewer.id] ?? 0;
}

/** The account as a viewer sees it: `share` is their part (absent when whole), `owners` stays for the record. */
function asSeen(account, share) {
  const { share: _old, ...rest } = account;
  return share >= 100 - EPSILON ? rest : { ...rest, share };
}

/** The ids of the accounts a viewer sees. Without a viewer (the server's own jobs), every account. */
export function visibleIds(accounts, viewer) {
  return new Set(accounts.filter(a => viewerShare(a, viewer) > 0).map(a => a.id));
}

/** The workspace's accounts as a viewer sees them: only theirs and joint ones, each at their share. */
export function accountsFor(accounts, viewer) {
  if (!viewer) return accounts;
  return accounts.flatMap(a => {
    const share = viewerShare(a, viewer);
    return share > 0 ? [asSeen(a, share)] : [];
  });
}

/** The account once a person leaves the household: their part passes to the admin. Others' accounts are unchanged. */
export function withoutPerson(account, personId) {
  const owners = account.owners;
  if (!owners || !(personId in owners)) return account;
  const { [personId]: part, ...rest } = owners;
  return { ...account, owners: { ...rest, [ADMIN_ID]: (rest[ADMIN_ID] ?? 0) + part } };
}
