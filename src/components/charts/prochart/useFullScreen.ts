// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The chart across the whole screen, with a step of its own in the history: Back closes it, not the listing.
import { type RefObject, useEffect, useRef, useState } from 'react';

/** `onChange` runs each time the page goes into or out of full screen, whoever asked. */
export function useFullScreen(frame: RefObject<HTMLElement | null>, onChange: () => void) {
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState(false);
  const changed = useRef(onChange);
  changed.current = onChange;
  // Only where the browser says an element can take it: an iPhone has no such full screen, and the button would only
  // fail there. Refused anyway, the menu stays and says so.
  const can =
    typeof document !== 'undefined' &&
    document.fullscreenEnabled === true &&
    typeof HTMLElement.prototype.requestFullscreen === 'function';

  useEffect(() => {
    const back = () => {
      if (frame.current && document.fullscreenElement === frame.current) void document.exitFullscreen();
    };
    // Closed another way than Back, the step it took in the history goes again.
    const exit = () => {
      const now = Boolean(frame.current) && document.fullscreenElement === frame.current;
      if (now && !window.history.state?.chartFull) {
        // Started from the chart tools sheet, full screen takes that sheet's step (the sheet closes as it begins), so
        // one Back leaves full screen and the next leaves the listing.
        const { dialogs: menu, ...state } = (window.history.state ?? {}) as Record<string, unknown>;
        if (menu) window.history.replaceState({ ...state, chartFull: true }, '');
        else window.history.pushState({ ...state, chartFull: true }, '');
      } else if (!now && window.history.state?.chartFull) {
        window.history.back();
      }
      setFull(now);
      changed.current();
    };
    window.addEventListener('popstate', back);
    document.addEventListener('fullscreenchange', exit);
    return () => {
      document.removeEventListener('fullscreenchange', exit);
      window.removeEventListener('popstate', back);
    };
  }, [frame]);

  function toggle() {
    setFailed(false);
    const asked = document.fullscreenElement ? document.exitFullscreen() : frame.current?.requestFullscreen?.();
    if (!asked) return setFailed(true);
    asked.catch(() => setFailed(true));
  }
  return { full, can, failed, toggle };
}
