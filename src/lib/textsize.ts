// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The text size on screen: the larger of the app's own setting and, in the phone app, the phone's system text size.
// The shell (TextSizePlugin under mobile/) reports the system size and keeps the web view from scaling text by
// itself, so both phones grow text the same way, through the app's steps. A browser has its own zoom for that.
import { useSyncExternalStore } from 'react';

import { native } from './native';
import { beyondSteps, LARGEST_STEP, shownStep, stepForScale, type TEXT_STEPS } from './textscale.mjs';

export type TextStep = (typeof TEXT_STEPS)[number];
/** The root size of each step, as in tokens.css. */
const ROOT: Record<TextStep, number> = { small: 0.9375, default: 1, large: 1.125, xlarge: 1.25 };

let chosen: TextStep = 'default';
// Null while there is no phone setting to follow: a browser, or a shell without the plugin.
let system: TextStep | null = null;
// The phone's size past Extra large, as a root scale (1.25 when it is not past it).
let beyond = LARGEST_STEP;
const listeners = new Set<() => void>();

/** The root size shown against the default: a step's, or the phone's own past Extra large. */
const shownScale = () => {
  const step = shownStep(chosen, system);
  return step === 'xlarge' ? Math.max(ROOT.xlarge, beyond) : ROOT[step];
};

function apply() {
  const root = document.documentElement;
  const step = shownStep(chosen, system);
  if (root.dataset.textSize !== step) root.dataset.textSize = step;
  // Past Extra large the root takes the phone's size itself (the steps' own sizes are in tokens.css), and the page
  // is told, so its layouts keep words and figures to the screen's width (src/styles/shell).
  const scale = shownScale();
  const beyondNow = scale > ROOT.xlarge;
  if (beyondNow) {
    root.style.setProperty('font-size', `${scale * 100}%`);
    root.style.setProperty('--text-beyond', String(scale / ROOT.xlarge));
  } else {
    root.style.removeProperty('font-size');
    root.style.removeProperty('--text-beyond');
  }
  root.toggleAttribute('data-text-beyond', beyondNow);
  listeners.forEach(listener => listener());
}

/** The step chosen in Settings → Appearance; the page shows it unless the phone's own is larger. */
export function setChosenTextSize(step: TextStep) {
  chosen = step;
  apply();
}

/** The phone's own step, or default in a browser. */
export const systemTextSize = () => system ?? 'default';

async function readSystem() {
  const call = native();
  if (!call) return;
  try {
    const { scale } = await call('TextSize', 'get');
    system = stepForScale(Number(scale));
    beyond = beyondSteps(Number(scale));
  } catch {
    // A shell without the plugin: the app's own setting alone.
    system = null;
  }
  apply();
}

/** In the phone app: follows the system text size from the start (the lock screen and sign-in too) and on changes. */
export function followSystemTextSize() {
  if (!native()) return;
  // Until it answers, no smaller than the usual size, so small text doesn't show first and then grow.
  system = 'default';
  void readSystem();
  // The iPhone shell says when the size changed; coming back from the phone's settings is checked too.
  window.addEventListener('olvos:textsize', () => void readSystem());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void readSystem();
  });
}

const subscribe = (change: () => void) => {
  listeners.add(change);
  return () => {
    listeners.delete(change);
  };
};
const current = () => shownStep(chosen, system);
/** The step on screen and its scale against the default (the phone's own past Extra large), kept current. */
export function useTextSize(): { step: TextStep; scale: number; system: TextStep } {
  const step = useSyncExternalStore(subscribe, current, current);
  const phone = useSyncExternalStore(subscribe, systemTextSize, systemTextSize);
  const scale = useSyncExternalStore(subscribe, shownScale, shownScale);
  return { step, scale, system: phone };
}
