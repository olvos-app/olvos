// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One sheet handing over to another: the next opens only once the first is gone, never on top of it.

/**
 * Opens the next sheet once `clear()` holds and the page has settled. After `limit` ms nothing opens and `abort()`
 * runs. Returns a cancel.
 * @param {{ clear: () => boolean, open: () => void, abort?: () => void, limit?: number,
 *   frame?: (run: () => void) => unknown, now?: () => number }} input
 * @returns {() => void}
 */
export function handOver({
  clear,
  open,
  abort = () => {},
  limit = 1500,
  frame = run => requestAnimationFrame(run),
  now = () => performance.now(),
}) {
  let live = true;
  const asked = now();
  const next = () => {
    if (!live) return;
    if (!clear()) {
      if (now() - asked < limit) return void frame(next);
      live = false;
      return abort();
    }
    // Checked again as it opens: something else (search, another sheet) may have opened while the page settled.
    const settled = () => {
      if (!live) return;
      if (!clear()) return next();
      live = false;
      open();
    };
    frame(() => (live && clear() ? frame(settled) : next()));
  };
  frame(next);
  return () => {
    live = false;
  };
}
