// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What people save under a holding's key (notes, targets, strategies) follows the holding when corrected facts, such as
// its ISIN or class, give it another key. Positions are followed by the key of their own, which facts never change.
import { HOLDING_NOTES_KEY } from '../../shared/investments/holdingnotes.mjs';
import { movedKeys, rekeyed } from '../../shared/investments/instruments.mjs';
import { asServer, asViewer } from '../access/viewer.mjs';
import { HOLDING_TARGETS_KEY } from './allocation.mjs';
import { STRATEGIES_KEY } from './strategies.mjs';

const targetsMoved = (saved, moves) => ({
  ...saved,
  targets: rekeyed(saved.targets, moves),
  ...(saved.glide ? { glide: { ...saved.glide, targets: rekeyed(saved.glide.targets, moves) } } : {}),
});

const KEPT = {
  [HOLDING_NOTES_KEY]: (saved, moves) => ({ ...saved, holdings: rekeyed(saved.holdings, moves) }),
  [HOLDING_TARGETS_KEY]: targetsMoved,
  [STRATEGIES_KEY]: (saved, moves) => ({
    ...saved,
    strategies: (saved.strategies ?? []).map(s => (s.dimension === 'holding' ? targetsMoved(s, moves) : s)),
  }),
};

export function createHoldingKeys(store, analytics) {
  // The last change's moves: undoing one that joined two holdings gives each its own back.
  let last = [];
  const move = moves => {
    for (const [id, follow] of Object.entries(KEPT)) {
      for (const { person, value } of store.cache.copies(id)) {
        const put = () => store.cache.put(id, follow(value, moves));
        if (person) asViewer({ id: person, role: 'member', mode: 'me' }, put);
        else asServer(put);
      }
    }
  };
  const during = (change, undoing) =>
    store.transaction(() => {
      const before = asServer(() => analytics.keysByPosition());
      const result = change();
      const after = asServer(() => analytics.keysByPosition());
      const moves = movedKeys(before, after);
      if (undoing) {
        const now = new Set(after.values());
        for (const [from, to] of last) {
          if (now.has(from) && !moves.some(([old]) => old === to)) moves.push([to, from]);
        }
      }
      if (moves.length) move(moves);
      last = undoing ? [] : moves;
      return result;
    });
  return {
    /** Runs a change of saved facts, and moves what was saved under each key it replaced, all or nothing. */
    follow: change => during(change, false),
    /** The same for undoing the last change. */
    followUndo: change => during(change, true),
  };
}
