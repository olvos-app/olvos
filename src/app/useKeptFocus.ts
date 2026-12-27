// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Focus that isn't lost with the row it was on.
import { useEffect } from 'react';

/** After `changed`, focus left on the page itself (its button went with its row) moves to the first match. */
export function useKeptFocus(changed: unknown, selector: string) {
  useEffect(() => {
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(selector)?.focus();
  }, [changed, selector]);
}
