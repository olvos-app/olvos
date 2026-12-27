// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A finger that sets off upward or downward scrolls the page, as anywhere else on a phone: the chart library claims
// every drag (touch-action none, and it stops the page for a vertical one), so such a swipe never reaches it. Across
// the chart it still pans; in full screen the chart keeps every drag.
import { type RefObject, useEffect } from 'react';

export function usePageSwipe(holder: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const plot = holder.current;
    if (!plot) return;
    let start: { x: number; y: number } | null = null;
    let page = false;
    const begin = (event: TouchEvent) => {
      page = false;
      const touch = event.touches[0];
      start =
        event.touches.length === 1 && !document.fullscreenElement && touch
          ? { x: touch.clientX, y: touch.clientY }
          : null;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!page && start && touch && event.touches.length === 1) {
        const [dx, dy] = [Math.abs(touch.clientX - start.x), Math.abs(touch.clientY - start.y)];
        // Decided where the library decides (five pixels), before it can stop the page.
        if (dx + dy >= 5) {
          page = dy > dx;
          start = null;
        }
      }
      if (page) event.stopPropagation();
    };
    // Its lift is the page's too: never read as a tap on the chart.
    const end = (event: TouchEvent) => {
      if (page) event.stopPropagation();
    };
    const options = { capture: true, passive: true };
    plot.addEventListener('touchstart', begin, options);
    plot.addEventListener('touchmove', move, options);
    plot.addEventListener('touchend', end, options);
    return () => {
      plot.removeEventListener('touchstart', begin, options);
      plot.removeEventListener('touchmove', move, options);
      plot.removeEventListener('touchend', end, options);
    };
  }, [holder]);
}
