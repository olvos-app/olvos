// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The website links to one panel of a page: ?panel=<its heading>, with `advanced` for those only Advanced shows.
const asked = new URLSearchParams(window.location.search);
const LOOK_FOR = 15_000;
const SETTLE = 1500;
/** Room for a phone's top bar. */
const BELOW_BAR = '80px';

if (asked.has('advanced')) {
  localStorage.setItem('olvos-detail', 'advanced');
  localStorage.setItem('olvos-page-layouts', JSON.stringify({ investments: { preset: 'all' } }));
}

/** Brings the panel into view, and keeps it there while the cards above it fill, until the visitor does something. */
export function showPanel() {
  const name = asked.get('panel');
  if (!name) return;
  const end = performance.now() + LOOK_FOR;
  let found: HTMLElement | undefined;
  let settled = Infinity;
  let taken = false;
  const INPUT = ['keydown', 'pointerdown', 'wheel', 'touchmove'];
  const take = () => (taken = true);
  for (const input of INPUT) window.addEventListener(input, take, { once: true, passive: true, capture: true });
  const look = () => {
    if (taken || performance.now() > Math.min(end, settled)) return;
    const heading = [...document.querySelectorAll<HTMLElement>('main :is(h2, h3)')].find(
      node => node.textContent?.trim() === name && node.offsetParent,
    );
    if (heading && heading !== found) {
      found = heading;
      settled = performance.now() + SETTLE;
      heading.tabIndex = -1;
      heading.style.outline = 'none'; // a place to read from, not a control
      heading.focus({ preventScroll: true });
    }
    if (found) {
      const card = found.closest<HTMLElement>('.card') ?? found;
      card.style.scrollMarginTop = BELOW_BAR;
      card.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    window.setTimeout(look, 100);
  };
  look();
}
