// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Holds a section's last finished height (pixels only, in this browser) while its content loads, preventing layout
// shift, until the content fills it or, once read, a few seconds pass, so a shorter or empty card never leaves a gap.
import { type HTMLAttributes, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';

const KEY = 'olvos-section-heights-v1';
const HOLD_MS = 4000;

function load(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}'); // convention: allow storage (layout only: heights in pixels)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .filter(
          (entry): entry is [string, number] =>
            /^[\w:-]{1,60}$/.test(entry[0]) &&
            Number.isInteger(entry[1]) &&
            Number(entry[1]) >= 0 &&
            Number(entry[1]) <= 6000,
        )
        .slice(0, 240),
    );
  } catch {
    return {};
  }
}
const kept = load();
let saving = 0;
function save() {
  window.clearTimeout(saving);
  saving = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(kept)); // convention: allow storage (layout only)
    } catch {
      // Full or blocked: the next visit starts without held heights, as a first one does.
    }
  }, 500);
}

/** What says that part of a section is still being read: its height now isn't the one it will have. */
const READING = '[aria-busy="true"], .loading-line';
export const isReading = (node: Element) => node.querySelector(READING) !== null;

/** Calls `changed` whenever the reading inside `node` starts or ends; returns what stops it. */
export function watchReading(node: Element, changed: (reading: boolean) => void) {
  let last = isReading(node);
  const observer = new MutationObserver(() => {
    const now = isReading(node);
    if (now !== last) changed((last = now));
  });
  observer.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy', 'class'] });
  return () => observer.disconnect();
}

/** A phone and a wide window give the same section different heights. */
const keyOf = (id: string) => `${id}:${window.matchMedia('(max-width: 600px)').matches ? 'narrow' : 'wide'}`;

export function Steady({
  id,
  children,
  className = '',
  ...rest
}: { id: string; children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) {
  const key = keyOf(id);
  const inner = useRef<HTMLDivElement>(null);
  // The height to hold; 0 when nothing stood here last time, so a card that only says it is reading isn't shown.
  const [held, setHeld] = useState<number | null>(() => kept[key] ?? null);
  // Nothing drawn in it yet: then its room is shown faintly, so the page doesn't read as having a hole in it. Only
  // after a moment: a card coming from memory fills it within a frame or two, and shouldn't flash a placeholder.
  const [empty, setEmpty] = useState(true);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), 250);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const node = inner.current;
    if (!node) return;
    const note = (h: number) => {
      if (kept[key] === h) return;
      kept[key] = h;
      save();
    };
    let late = false;
    let reading = isReading(node);
    const settle = () => {
      // Hidden with the part of the page it is in: it has no height to speak of.
      const shown = node.parentElement!.parentElement!.getClientRects().length > 0;
      const h = Math.ceil(node.getBoundingClientRect().height);
      setEmpty(h === 0);
      if (reading) {
        // A last visit without it says nothing about one that takes this long.
        if (late) setHeld(now => (now === 0 ? null : now));
        return;
      }
      if (shown && (h > 0 || late)) note(h);
      // Read, or time's up: the content alone decides, even if empty.
      setHeld(now => (now !== null && (late || now === 0 || h >= now - 8) ? null : now));
    };
    const timer = window.setTimeout(() => {
      late = true;
      settle();
    }, HOLD_MS);
    const observer = new ResizeObserver(settle);
    observer.observe(node);
    const stop = watchReading(node, now => {
      reading = now;
      settle();
    });
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      stop();
    };
  }, [key]);
  return (
    <div
      id={id}
      {...rest}
      className={`${className}${held === null ? '' : ' steady-held'}${held && empty && waited ? ' steady-holding' : ''}`}
      style={held === 0 ? { display: 'none' } : held ? { minHeight: held } : undefined}
    >
      <div ref={inner}>{children}</div>
    </div>
  );
}

/**
 * How many rows a list had when it was last read, for the stand-in that holds its room; `usual` on a first visit.
 * `now` is null while it is read.
 */
export function useLastRows(id: string, now: number | null, usual: number) {
  const key = `${id}:rows`;
  useEffect(() => {
    if (now === null || kept[key] === now) return;
    kept[key] = now;
    save();
  }, [key, now]);
  return kept[key] ?? usual;
}

/**
 * On a first visit no height is known, so what stands under parts of unknown length waits until they are read, for a
 * few seconds at most: it appears where it stays. `ids` are the `Steady` parts above it, inside `above`.
 */
export function Below({
  above,
  ids,
  children,
}: {
  above: RefObject<HTMLElement | null>;
  ids: string[];
  children: ReactNode;
}) {
  const [waiting, setWaiting] = useState(() => !ids.some(id => keyOf(id) in kept));
  useEffect(() => {
    const node = above.current;
    if (!waiting || !node) return;
    const done = () => setWaiting(false);
    if (!isReading(node)) return done();
    const timer = window.setTimeout(done, HOLD_MS);
    const stop = watchReading(node, reading => !reading && done());
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [waiting, above]);
  return <div style={{ display: waiting ? 'none' : 'contents' }}>{children}</div>;
}
