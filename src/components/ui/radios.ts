// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Keyboard for a group of buttons with radio roles, as native radios behave: one Tab stop (the chosen one, or the
// first when none is), arrow keys move and choose, Home and End go to the ends.
import type { KeyboardEvent } from 'react';

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function radioGroup<T>(values: readonly T[], current: T | null | undefined, choose: (value: T) => void) {
  const at = values.indexOf(current as T);
  return {
    /** For the element with role="radiogroup". */
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (!values.length || event.altKey || event.ctrlKey || event.metaKey) return;
      const step = STEPS[event.key];
      const from = at < 0 ? 0 : at;
      const next =
        step !== undefined
          ? (from + step + values.length) % values.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? values.length - 1
              : -1;
      if (next < 0) return;
      event.preventDefault();
      choose(values[next]);
      event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
    },
    /** For each radio, by its value: only one of them is a Tab stop. */
    tabIndex: (value: T) => (value === current || (at < 0 && value === values[0]) ? 0 : -1),
  };
}
