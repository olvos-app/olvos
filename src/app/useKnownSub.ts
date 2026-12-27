// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whether the address's sub names something the page knows, so a mistyped or old link can say "not found".
import { useRef } from 'react';

import { useRoute } from './router';

/**
 * True with no sub, or one in `known`. One that was known and then went away (an account removed while its page was
 * open) stays true, so the page falls back to its combined view instead of jumping to "not found".
 */
export function useKnownSub(known: readonly string[]): boolean {
  const { sub } = useRoute();
  const seen = useRef<string | null>(null);
  if (!sub) return true;
  if (known.includes(sub)) {
    seen.current = sub;
    return true;
  }
  return seen.current === sub;
}
