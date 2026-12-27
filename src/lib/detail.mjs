// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The detail level: Simple shows each page's essentials with nothing to arrange; Advanced adds page views,
// Customize, saved views and the technical sections (access tokens, data health). One of a person's synced choices,
// read only when the copy in this browser is theirs (keptfor.mjs).
import { keptValue } from './keptfor.mjs';

export const DETAIL_KEY = 'olvos-detail';
export const DETAILS = ['simple', 'advanced'];
/** Keys that only an Advanced user could have written, so an existing arrangement keeps its full interface. */
const ARRANGED = ['olvos-overview-layout-v4', 'olvos-overview-preset', 'olvos-page-layouts'];

/** The saved level, else Simple for a new browser and Advanced for one that has already arranged a page. */
export function readDetail(storage = globalThis.localStorage) {
  try {
    const value = storage ? keptValue(storage, DETAIL_KEY) : null;
    if (DETAILS.includes(value)) return value;
    const arranged = ARRANGED.some(key => {
      const saved = storage?.getItem(key);
      return Boolean(saved) && saved !== '{}';
    });
    return arranged ? 'advanced' : 'simple';
  } catch {
    return 'simple';
  }
}
