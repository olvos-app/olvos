// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What opened a dialog or panel, so closing it can give the focus back. Usually that is whatever has the focus; Safari
// doesn't focus a button when it is pressed, so there the control that was just pressed stands in.

const PRESSABLE = 'button, a[href], summary, [role="button"], [role="menuitem"], [tabindex]';
/** A press older than this opened something else. */
const RECENT_MS = 1000;
let pressed: { control: HTMLElement; at: number } | null = null;

if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    event => {
      const control = event.target instanceof Element ? event.target.closest<HTMLElement>(PRESSABLE) : null;
      pressed = control ? { control, at: Date.now() } : null;
    },
    true,
  );
  // A key opened it instead: the focus is where the person is.
  document.addEventListener('keydown', () => (pressed = null), true);
}

/** The control to give the focus back to, noted as something opens; null when nothing on the page opened it. */
export function currentOpener(): HTMLElement | null {
  // The press comes first: in Safari the focus may still be on whatever was used before.
  if (pressed && pressed.control.isConnected && Date.now() - pressed.at < RECENT_MS) return pressed.control;
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}
