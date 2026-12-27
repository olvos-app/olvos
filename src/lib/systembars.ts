// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone's own bars follow the app's light or dark look: the browser bar takes the page colour, and in the phone
// app the status bar's icons are set to read on it (Capacitor's SystemBars), also when only the app is dark.
import { native } from './native';

/** Paints the bars for the theme and palette now on the page; called after either changes. */
export function paintBars() {
  const root = document.documentElement;
  const colour = getComputedStyle(root).getPropertyValue('--bg').trim();
  if (colour) {
    document.querySelectorAll('meta[name="theme-color"]').forEach(meta => meta.setAttribute('content', colour));
  }
  void native()?.('SystemBars', 'setStyle', { style: root.dataset.theme === 'dark' ? 'DARK' : 'LIGHT' })?.catch(
    () => {},
  );
}

// The Android shell asks again once the phone has switched between light and dark, which resets its bars
// (MainActivity). Defined in every build so it can be tested in a browser.
(window as unknown as { olvosBars: () => void }).olvosBars = paintBars;
