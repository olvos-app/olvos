// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What one household member may use in a day of something the household pays for or shares: the AI key, a data
// provider's free calls. The admin, and the server's own work, are not counted. In memory: a restart starts again.
import { localDate } from '../../shared/core/period.mjs';
import { currentViewer } from '../access/viewer.mjs';

/** `take()` says whether the viewer may use one more today, and counts it. */
export function createAllowance(most, today = localDate) {
  let day = null;
  let used = new Map();
  return {
    take() {
      const viewer = currentViewer();
      if (viewer?.role !== 'member') return true;
      if (day !== today()) [day, used] = [today(), new Map()];
      const count = used.get(viewer.id) ?? 0;
      if (count >= most) return false;
      used.set(viewer.id, count + 1);
      return true;
    },
  };
}
