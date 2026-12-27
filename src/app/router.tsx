// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Minimal hash router (see routes.mjs) so every view can be bookmarked.
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { hashFor, routeFromHash } from '../../shared/app/routes.mjs';
import { onDialogStep } from '../lib/dialogsteps';
import { reducedMotion } from '../lib/motion';

interface Started {
  ready?: Promise<unknown>;
  finished?: Promise<unknown>;
}
type Transitions = Document & { startViewTransition?: (update: () => void) => Started | undefined };
// Android's web view leaves pieces of a page's snapshot on screen, so there the whole window cross-fades.
// shell/shell.css reads the same mark for the blurred bar.
if (/\bAndroid\b/.test(navigator.userAgent)) {
  document.documentElement.dataset.fade = 'window';
  document.documentElement.dataset.platform = 'android';
}
/** Into a page inside another, or back out of it: the only moves with a direction (main pages are peers). */
type Step = 'forward' | 'back' | null;
const stepOf = (from: { page: string; sub: string }, to: { page: string; sub: string }): Step =>
  from.page !== to.page || from.sub === to.sub ? null : !from.sub ? 'forward' : !to.sub ? 'back' : null;
/** On a phone, where a page inside another takes the whole screen. */
const phone = () => window.matchMedia('(max-width: 860px)').matches;
let stepTimer = 0;
/**
 * A short fade between main pages where the browser supports it, and on a phone a small move into a page inside
 * another and back out; nothing else within a page, nothing under reduced motion.
 */
function transition(apply: () => void, pageChanged: boolean, step: Step = null) {
  const doc = document as Transitions;
  const root = document.documentElement;
  const still = reducedMotion();
  if (!pageChanged) {
    apply();
    // A step inside a page (a holding, a section and back) moves the live page itself, not a picture of it: a press
    // during the motion reaches what is under it. While a view transition runs, every press goes to the page's root.
    if (!step || !phone() || still) return;
    delete root.dataset.step;
    void root.offsetWidth; // a step straight after another starts again
    root.dataset.step = step;
    clearTimeout(stepTimer);
    stepTimer = window.setTimeout(() => delete root.dataset.step, 260);
    return;
  }
  if (!doc.startViewTransition || still) return apply();
  delete root.dataset.step;
  // A quicker page change skips this one: its promises reject then, which is expected, not an error to report.
  const started = doc.startViewTransition(() => flushSync(apply));
  started?.ready?.catch(() => {});
  void started?.finished?.catch(() => {});
}

/** Says whether a page's code still has to be fetched (a promise for it) or is here (null). Set by the app shell. */
let prepare: (page: string) => Promise<unknown> | null = () => null;
export function setPagePreparer(preparer: typeof prepare) {
  prepare = preparer;
}

type Route = {
  page: string;
  sub: string;
  params: Record<string, string>;
  /** The address names no page (Overview stands behind it). */
  missing: boolean;
  /** `keepScroll`: the page places the view itself (a section beside a side menu), instead of going to the top. */
  navigate: (
    page: string,
    sub?: string,
    params?: Record<string, string>,
    options?: { keepScroll?: boolean; replace?: boolean },
  ) => void;
  /**
   * Back from a page inside another: to the place it was opened from (its scroll, its filters) when that was a page of
   * Olvos, through the browser's own history; to `page` when it was opened directly, from a link or a new tab.
   */
  back: (page: string) => void;
};
/** How many of Olvos's own pages lie behind this history entry: none for one opened directly. */
const depth = () => (typeof window.history.state?.olvos === 'number' ? window.history.state.olvos : 0);

/**
 * Back puts you where you were on the page you return to. The browser's own restoring runs before a page has drawn
 * its cards, when it is still too short to scroll that far, so the place is kept with each history entry and set again
 * once the page is tall enough (or after two seconds); a scroll of your own meanwhile wins.
 */
function keepPlace() {
  window.history.replaceState({ ...window.history.state, scroll: window.scrollY }, '');
}
function returnTo(y: unknown) {
  if (typeof y !== 'number' || y <= 0) return;
  const until = performance.now() + 2000;
  let stopped = false;
  const stop = () => (stopped = true);
  const events = ['wheel', 'touchstart', 'keydown'] as const;
  for (const name of events) window.addEventListener(name, stop, { once: true, passive: true });
  const step = () => {
    if (stopped) return;
    const room = document.documentElement.scrollHeight - window.innerHeight;
    if (room >= y || performance.now() > until) {
      window.scrollTo({ top: y, behavior: 'instant' });
      for (const name of events) window.removeEventListener(name, stop);
      return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
const Context = createContext<Route | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState(() => routeFromHash(window.location.hash));
  const turns = useRef(0);
  const current = useRef(route.page);
  current.current = route.page;
  const shown = useRef(route);
  shown.current = route;
  // The address last handled: Back fires both popstate and hashchange for one step, and a page chosen here changes the
  // address without either, so each address is handled once and its motion runs once.
  const handled = useRef(window.location.hash);
  useEffect(() => {
    let swiped = false;
    const sync = (event: Event) => {
      if (event.type === 'popstate') {
        swiped = (event as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true;
      }
      if (window.location.hash === handled.current) {
        if (event.type === 'hashchange') swiped = false;
        return;
      }
      handled.current = window.location.hash;
      // Back, Forward or a typed address overrides a page change that was still waiting for its code.
      turns.current += 1;
      delete document.documentElement.dataset.navigating;
      const next = routeFromHash(window.location.hash);
      // A swipe the browser animated (iOS) has its own motion: no fade or step on top of it.
      transition(
        () => setRoute(next),
        next.page !== current.current && !swiped,
        swiped ? null : stepOf(shown.current, next),
      );
      if (event.type === 'popstate') returnTo((event as PopStateEvent).state?.scroll);
      if (event.type === 'hashchange') swiped = false;
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);
  function navigate(
    page: string,
    sub = '',
    params: Record<string, string> = {},
    { keepScroll = false, replace = false } = {},
  ) {
    // The address changes at once, so Back, a reload and a copied link all mean what was just chosen.
    const hash = hashFor(page, sub, params);
    // Chosen from inside a dialog, the page takes the place of the dialog's own step (dialogsteps.ts).
    if (window.location.hash !== hash) {
      if (onDialogStep() || replace) {
        window.history.replaceState({ olvos: depth() }, '', hash);
      } else {
        keepPlace();
        window.history.pushState({ olvos: depth() + 1 }, '', hash);
      }
      handled.current = hash;
    }
    const go = () => {
      // The new page and its place are set in one step, inside the transition: the old page is pictured where it was,
      // never jumped to the top first. Moving between sections of one view keeps your place.
      const top = !keepScroll && (page !== route.page || sub !== route.sub);
      transition(
        () => {
          setRoute({ page, sub, params, missing: false });
          if (top) window.scrollTo({ top: 0, behavior: 'instant' });
        },
        page !== route.page,
        stepOf(route, { page, sub }),
      );
    };
    // While a page's code is on its way the current page stays, with a progress line, instead of an empty
    // placeholder; a newer choice made meanwhile (another page, or Back) wins.
    const coming = page !== route.page ? prepare(page) : null;
    const turn = ++turns.current;
    delete document.documentElement.dataset.navigating;
    if (!coming) return go();
    document.documentElement.dataset.navigating = '';
    void coming
      .catch(() => {})
      .then(() => {
        if (turn !== turns.current) return;
        delete document.documentElement.dataset.navigating;
        go();
      });
  }
  function back(page: string) {
    if (depth() > 0) window.history.back();
    // Opened straight from a link, the page it goes up to takes this one's place, so the phone's Back never returns
    // here in a loop.
    else navigate(page, '', {}, { replace: true });
  }
  return <Context value={{ ...route, navigate, back }}>{children}</Context>;
}

export function useRoute() {
  const value = useContext(Context);
  if (!value) throw Error('Router provider is missing.'); // convention: allow text
  return value;
}
