// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What goes away once it has done its work (a retry): focus inside it moves to the control named, never to nowhere.
import { type ReactNode, useLayoutEffect, useRef } from 'react';

export function FocusHandoff({ to, children }: { to: string; children: ReactNode }) {
  const inside = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = inside.current;
    return () => {
      if (!element?.contains(document.activeElement)) return;
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        document.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
      });
    };
  }, [to]);
  return (
    <div className="focus-handoff" ref={inside}>
      {children}
    </div>
  );
}
