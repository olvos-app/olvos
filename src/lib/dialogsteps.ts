// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An open dialog owns a step in the history, at the same address: Back (the browser's, Android's, an iPhone's edge
// swipe) closes the dialog first and leaves the page as it is. A dialog closed by its own buttons takes its step away
// again, without going anywhere. Used by Dialog in ui.tsx.

type Open = { depth: number; back: () => void; at: string };
const open: Open[] = [];
// Steps this module takes away itself, and the address they stand on: the history moving back for them is no one
// else's business, unless it landed elsewhere (an address changed meanwhile), which the page then follows.
let ours = 0;
let oursAt = '';
// Where that step back should land (how many dialog steps), and whether an address change came while it was on its
// way: a page chosen or an address typed in that moment would otherwise be undone by the step back landing after it.
let oursDepth = 0;
let moved = false;
// The address typed or followed in that moment, if any (a page chosen in the app takes the dialog's own entry instead).
let movedTo = '';
// After a page chosen in the app, the step back passes over the old page on its way forward again: its hashchange
// is held from the router, so the old page never shows for a moment.
let passing = '';
// A step back that never arrives (a browser may drop it for a navigation) stops being waited for.
let oursTimer = 0;
let tidying = 0;
let tidyingAt = '';

/** The step of the topmost open dialog (0 with none open). */
const top = () => open.reduce((most, dialog) => Math.max(most, dialog.depth), 0);

/** How many dialog steps the current history entry stands on (0 for a page). */
const steps = (): number => {
  const depth = (window.history.state as { dialogs?: unknown } | null)?.dialogs;
  return typeof depth === 'number' && depth > 0 ? depth : 0;
};

// What waits for the page's own entry: run once no dialog is open and no step is being taken away.
const waiting = new Set<() => void>();
function settle() {
  if (open.length || tidying || ours > 0 || steps() > 0) return;
  for (const run of [...waiting]) {
    waiting.delete(run);
    run();
  }
}

/** Runs `run` once the history stands on the page's own entry again; returns what stops the waiting. */
export function onPageEntry(run: () => void): () => void {
  waiting.add(run);
  settle();
  return () => waiting.delete(run);
}

/** Takes away the steps of dialogs no longer open, once whatever closed them has finished (a save may navigate). */
function tidy() {
  window.clearTimeout(tidying);
  tidyingAt = window.location.href;
  tidying = window.setTimeout(() => {
    tidying = 0;
    const extra = steps() - top();
    if (extra <= 0) return settle();
    ours += 1;
    oursAt = window.location.href;
    oursDepth = steps() - extra;
    moved = false;
    movedTo = '';
    window.clearTimeout(oursTimer);
    oursTimer = window.setTimeout(() => {
      ours = 0;
      moved = false;
      movedTo = '';
    }, 2000);
    window.history.go(-extra);
  }, 0);
}

// A reload keeps the entry's state, though no dialog is open any more: back to the page's own entry.
if (steps() > 0) tidy();

// An address typed or a link followed while a step back is on its way.
window.addEventListener(
  'hashchange',
  event => {
    if (passing && window.location.href === passing) {
      passing = '';
      event.stopImmediatePropagation();
      return;
    }
    if (ours > 0) {
      moved = true;
      movedTo = window.location.href;
    }
  },
  true,
);

window.addEventListener(
  'popstate',
  event => {
    if (passing && window.location.href !== passing) passing = '';
    // A step back lands where it was taken, as a dialog's step and its page share one address. Anywhere else is an
    // address typed or a link followed meanwhile (that fires popstate too): the router follows it, and the step back
    // still to come knows the page moved.
    if (ours > 0 && window.location.href !== oursAt) {
      moved = true;
      movedTo = window.location.href;
    } else if (ours > 0) {
      ours -= 1;
      event.stopImmediatePropagation();
      // The page changed while the step back was on its way. An address typed or followed is opened again as a new
      // entry; a page or dialog chosen in the app took the dialog’s own entry, one step forward.
      if (moved || steps() !== oursDepth) {
        const to = movedTo;
        moved = false;
        movedTo = '';
        if (to) {
          // Landed on the dialog's own entry (it stays in the history): that entry becomes the page, its dialog step
          // cleared (a replaced address alone keeps it in some browsers), so Back from it never meets a dialog's step;
          // the router is told as for any move. Landed on the page before it: the page goes on as a new entry.
          if (steps() > 0) {
            window.history.replaceState(null, '', to);
            window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
          } else {
            window.location.assign(to);
          }
        } else {
          passing = window.location.href;
          window.setTimeout(() => (passing = ''), 500);
          window.history.forward();
        }
        return;
      }
      // A dialog opened while the history was on its way back gets its step again.
      for (let depth = steps() + 1; depth <= top(); depth++) {
        window.history.pushState({ dialogs: depth }, '', window.location.href);
      }
      settle();
      return;
    }
    // Back taken before a closed dialog's step was taken away: that step took it, so it goes on to the page meant.
    const early = tidying !== 0 && window.location.href === tidyingAt;
    window.clearTimeout(tidying);
    tidying = 0;
    const depth = steps();
    const above = open.filter(dialog => dialog.depth > depth);
    if (!above.length && early && depth <= top()) {
      event.stopImmediatePropagation();
      window.history.back();
      return;
    }
    if (!above.length) {
      // Forward onto the step of a dialog closed earlier: there is nothing to show there, so it is passed over.
      if (depth > top()) tidy();
      if (depth > 0) event.stopImmediatePropagation();
      return;
    }
    // Still at the same address: the page under the dialog stays as it is. At another (a page chosen from the dialog
    // took its step, or an address typed), the page follows, and the dialog is only asked to close.
    const here = above.every(dialog => dialog.at === window.location.href);
    if (here) event.stopImmediatePropagation();
    for (const dialog of above.reverse()) {
      dialog.back();
      // One that stays open (it asks first about what was typed) takes its step again, so Back never passes it.
      window.setTimeout(() => {
        if (here && open.includes(dialog) && steps() < dialog.depth && window.location.href === dialog.at) {
          window.history.pushState({ dialogs: dialog.depth }, '', window.location.href);
        }
      }, 0);
    }
  },
  true,
);

/**
 * Gives a dialog opening now its step; `back` is what Back does to it (closing as its Cancel does). Returns what to
 * call as it closes.
 */
export function dialogStep(back: () => void): () => void {
  // A dialog closed in the same moment (one replaced by another) left its step: the new one takes it over.
  const left = steps() > top();
  const dialog: Open = { depth: left ? steps() : top() + 1, back, at: window.location.href };
  open.push(dialog);
  if (left) {
    window.clearTimeout(tidying);
    tidying = 0;
  } else {
    window.history.pushState({ dialogs: dialog.depth }, '', window.location.href);
  }
  return () => {
    open.splice(open.indexOf(dialog), 1);
    tidy();
  };
}

/**
 * True when the history stands on a dialog's step: a page change then takes its place instead of adding one, and the
 * step needs no taking away.
 */
export function onDialogStep() {
  if (ours > 0) moved = true;
  if (steps() === 0) return false;
  window.clearTimeout(tidying);
  tidying = 0;
  return true;
}
