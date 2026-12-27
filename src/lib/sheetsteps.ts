// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a phone every floating pop-up (a menu, a list to pick from, an explanation) opens as a sheet, so Back closes it
// as it closes a dialog, and the page stays. Each one open takes a dialog step; Back sends it Escape, as its own
// close does.
import { dialogStep } from './dialogsteps';

const POPPER = '[data-radix-popper-content-wrapper]';

/** Watches for pop-ups opening and closing while the screen is phone-sized. Returns what stops the watch. */
export function watchSheetSteps(phone: () => boolean): () => void {
  const steps = new Map<Element, () => void>();
  const sync = () => {
    const shown = phone() ? new Set(document.querySelectorAll(POPPER)) : new Set<Element>();
    for (const [sheet, done] of steps) {
      if (shown.has(sheet)) continue;
      steps.delete(sheet);
      done();
    }
    for (const sheet of shown) {
      if (steps.has(sheet)) continue;
      steps.set(
        sheet,
        dialogStep(() => {
          // Escape goes to what has focus inside the sheet, which every pop-up closes on.
          const target = sheet.contains(document.activeElement) ? document.activeElement! : sheet;
          target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        }),
      );
    }
  };
  const observer = new MutationObserver(sync);
  observer.observe(document.body, { childList: true });
  return () => {
    observer.disconnect();
    for (const done of steps.values()) done();
    steps.clear();
  };
}
