// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a phone the top bar names the page once its heading scrolls out of sight, like a native large title. The page's
// heading stays the real one; the bar's copy is for the eye only.
import { useEffect, useState } from 'react';

const BAR = 52;

export function useBarTitle(active: boolean, fallback: string) {
  const [state, setState] = useState({ title: fallback, shown: false });
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      // The heading on show: a page can keep another one out of sight (Settings' list while a section is open).
      const heading = [...document.querySelectorAll<HTMLElement>('#main-content h1')].find(
        h => h.offsetParent !== null,
      );
      const title = heading?.textContent?.trim() || fallback;
      // A page without a heading of its own (or still arriving) is named once it has been scrolled.
      const shown = heading ? heading.getBoundingClientRect().bottom < BAR : window.scrollY > BAR;
      setState(old => (old.title === title && old.shown === shown ? old : { title, shown }));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', later, { passive: true });
    // Pages arrive after their data: the heading may appear, or change, after the route has.
    const watch = new MutationObserver(later);
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      window.removeEventListener('scroll', later);
      watch.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [active, fallback]);
  return state;
}
