// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// After moving to another page, focus goes to its heading, so a screen reader starts there and the next Tab is inside
// the page instead of back in the navigation. Only when the destination changes (a page or one of its own pages),
// never for a filter or period, and never on the first load.
import { useEffect, useRef } from 'react';

/** How long to wait for a page whose code is still loading to draw its heading. */
const WAIT = 1500;

export function useFocusOnArrival(destination: string) {
  // Where the page was when it last moved focus (the first load counts as arrived already).
  const last = useRef(destination);
  useEffect(() => {
    if (last.current === destination) return;
    last.current = destination;
    const main = document.getElementById('main-content');
    if (!main) return;
    const started = performance.now();
    let frame = 0;
    const place = () => {
      // Something inside the page (a field that focuses itself) or a dialog already has it: leave it there.
      const active = document.activeElement;
      if (active && active !== document.body && (main.contains(active) || active.closest('[role="dialog"]'))) return;
      const heading = main.querySelector<HTMLElement>('h1');
      if (!heading && performance.now() - started < WAIT) {
        frame = requestAnimationFrame(place);
        return;
      }
      const target = heading ?? main;
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    };
    frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [destination]);
}
