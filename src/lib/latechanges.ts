// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A review sheet that saves as the person goes: the page behind it is read again once, when it closes, and again for
// a save that only finished after that.
import { useRef } from 'react';

export function useLateChanges(onClose: () => void, onChanged: () => void) {
  const changed = useRef(false);
  const closed = useRef(false);
  return {
    /** Called after each save the server took. */
    wrote: () => {
      changed.current = true;
      if (closed.current) onChanged();
    },
    close: () => {
      closed.current = true;
      onClose();
      if (changed.current) onChanged();
    },
  };
}
