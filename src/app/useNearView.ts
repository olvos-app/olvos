// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whether an element has come near the screen, so what it needs is asked for then and not before.
import { type RefObject, useEffect, useState } from 'react';

/** Turns true once `element` is within a short scroll of the screen, and stays so. `wait` false: true at once. */
export function useNearView(element: RefObject<Element | null>, wait = true) {
  const [near, setNear] = useState(!wait || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (near || !element.current) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element, near]);
  return near;
}
