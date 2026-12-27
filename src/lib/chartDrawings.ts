// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a person drew on each listing's price chart. The server keeps it for them (it follows them to every device and
// into backups, and leaves no listing names behind in the browser); this page holds the latest copy while it is open,
// forgotten on signing out.
import { cleanDrawings, drawingId, mergedDrawings } from '../../shared/markets/chartdrawings.mjs';
import { type ChartDrawing, getChartDrawings, saveChartDrawings, saveChartDrawingsOnLeave } from './api';
import { DRAFTS_CLEARED } from './drafts';

type Drawings = ChartDrawing[];
/** The latest copy on this page, by listing. */
const known = new Map<string, Drawings>();
/** Listings changed here and not yet confirmed saved: the next read keeps these changes beside the server's. */
const unsaved = new Set<string>();
/** Drawings taken away here and not yet confirmed saved: a read in flight never brings them back. */
const removed = new Map<string, Set<string>>();
/** Listings being read: a change made meanwhile waits for the read, then is saved with what was read. */
const reading = new Map<string, number>();
const waiting = new Map<string, number>();
/** Said with the listing's symbol when a save brought in drawings made elsewhere, so a chart shows them too. */
export const DRAWINGS_MERGED = 'olvos:drawings-merged';
/**
 * Listings whose drawings here, put together with another tab's, are more than can be kept: nothing is sent (the
 * server would refuse it) and the chart asks for one to be removed. Said with DRAWINGS_MERGED, as the chart shows
 * both tabs' drawings.
 */
const overfull = new Set<string>();
export const drawingsFull = (symbol: string) => overfull.has(symbol);
/** Shows what this page now has for the listing, both tabs' drawings, and whether it is more than can be kept. */
function merged(symbol: string, now: Drawings) {
  known.set(symbol, now);
  if (keepable(now)) overfull.delete(symbol);
  else overfull.add(symbol);
  window.dispatchEvent(new CustomEvent(DRAWINGS_MERGED, { detail: symbol }));
}
/** The server's copy this page last had, by listing: a save names it, so a change made elsewhere since is kept. */
const based = new Map<string, { at: string | null; drawings: Drawings }>();
const started = (symbol: string) => {
  const copy = based.get(symbol);
  return { base: copy?.at ?? null, from: (copy?.drawings ?? []).map(drawingId) };
};
/** Bumped on forgetting: an answer to a question asked before is dropped. */
let generation = 0;
/** Each read's number, and the newest one whose answer is in `known`: an older answer landing later never replaces it. */
let asks = 0;
const applied = new Map<string, number>();

/** Whether these drawings are ones the server keeps (known tools, small enough). */
export const keepable = (drawings: Drawings) => cleanDrawings(drawings) !== null;
const sameDrawing = (d: ChartDrawing) => JSON.stringify([d.name, d.points]);
/** Two lists as one, each drawing once. */
function together(mine: Drawings, theirs: Drawings): Drawings {
  const seen = new Set(mine.map(sameDrawing));
  return [...mine, ...theirs.filter(d => !seen.has(sameDrawing(d)))];
}

function send(symbol: string) {
  window.clearTimeout(waiting.get(symbol));
  waiting.set(
    symbol,
    window.setTimeout(() => {
      waiting.delete(symbol);
      const drawings = known.get(symbol) ?? [];
      // More than can be kept: stays unsaved until one is removed here (the server would refuse it).
      if (!keepable(drawings)) return;
      const asked = generation;
      // Numbered with the reads: a read asked for before this save, answering after it, never rolls it back.
      const ask = ++asks;
      void saveChartDrawings(symbol, drawings, started(symbol))
        .then(saved => {
          if (asked !== generation) return;
          // Changed here meanwhile: the copy this page started from stays the base, so the next save is merged on
          // the server and keeps whatever another tab added (taking the new copy as base without showing it here
          // would make the next save remove it).
          if (known.get(symbol) !== drawings) return;
          // A read asked for after this save already answered with a newer copy.
          if (ask < (applied.get(symbol) ?? 0)) return;
          applied.set(symbol, ask);
          // What the server keeps now (with another tab's drawings, if any) is the copy the next save starts from.
          based.set(symbol, { at: saved.at, drawings: saved.drawings });
          known.set(symbol, saved.drawings);
          overfull.delete(symbol);
          unsaved.delete(symbol);
          removed.delete(symbol);
          // Drawings made elsewhere came back with it: shown here too, or the next change here would take them away.
          const sent = new Set(drawings.map(drawingId));
          if (saved.drawings.some(d => !sent.has(drawingId(d)))) {
            window.dispatchEvent(new CustomEvent(DRAWINGS_MERGED, { detail: symbol }));
          }
        })
        .catch((error: { status?: number; data?: { reason?: string; drawings?: Drawings; at?: string | null } }) => {
          // Still unsaved: the next read keeps it and tries again. Unless refused as too many with another tab's:
          // then what this page did is put onto the server's copy, shown, and kept unsaved until one is removed.
          if (asked !== generation || error?.status !== 409 || error.data?.reason !== 'full') return;
          if (known.get(symbol) !== drawings) return;
          const theirs = error.data.drawings ?? [];
          const before = based.get(symbol);
          based.set(symbol, { at: error.data.at ?? null, drawings: theirs });
          merged(symbol, mergedDrawings(theirs, (before?.drawings ?? []).map(drawingId), drawings));
        });
    }, 500),
  );
}

/** What this page last had for the listing, to draw at once; null when it hasn't read it yet. */
export const drawingsNow = (symbol: string) => known.get(symbol) ?? null;

/** The listing's drawings from the server, with any change made here that isn't saved yet; null if forgotten meanwhile. */
export async function readDrawings(symbol: string): Promise<Drawings | null> {
  const asked = generation;
  const ask = ++asks;
  reading.set(symbol, (reading.get(symbol) ?? 0) + 1);
  try {
    const { drawings, at } = await getChartDrawings(symbol);
    if (asked !== generation) return null;
    // A newer read already answered: this older copy would roll it back.
    if (ask < (applied.get(symbol) ?? 0)) return known.get(symbol) ?? null;
    applied.set(symbol, ask);
    const before = based.get(symbol);
    based.set(symbol, { at: at ?? null, drawings });
    const mine = unsaved.has(symbol) ? (known.get(symbol) ?? []) : null;
    const gone = removed.get(symbol);
    const theirs = drawings.filter(d => !gone?.has(sameDrawing(d)));
    // Changes made here since the copy this page last had are put onto the new copy, as the server merges a save:
    // what another tab removed meanwhile stays removed. With no earlier copy (drawn before the first read answered),
    // what was drawn here is added to what is kept.
    const now = mine
      ? before
        ? mergedDrawings(theirs, before.drawings.map(drawingId), mine)
        : together(mine, theirs)
      : drawings;
    // Over the limit, or no longer (room made elsewhere): the chart shows it and says, or stops saying, so.
    if (mine && (!keepable(now) || overfull.has(symbol))) merged(symbol, now);
    else known.set(symbol, now);
    if (mine) send(symbol);
    return now;
  } finally {
    const left = (reading.get(symbol) ?? 1) - 1;
    if (left) reading.set(symbol, left);
    else reading.delete(symbol);
  }
}

/** Keeps the listing's drawings as they are now; false when they are more than can be kept (nothing changes). */
export function keepDrawings(symbol: string, drawings: Drawings): boolean {
  if (drawings.length && !keepable(drawings)) return false;
  // What was here and isn't now was taken away (Remove all, or one removed): the server's copy doesn't put it back.
  const kept = new Set(drawings.map(sameDrawing));
  const gone = removed.get(symbol) ?? new Set<string>();
  for (const drawing of known.get(symbol) ?? []) if (!kept.has(sameDrawing(drawing))) gone.add(sameDrawing(drawing));
  for (const key of kept) gone.delete(key);
  removed.set(symbol, gone);
  known.set(symbol, drawings);
  overfull.delete(symbol);
  unsaved.add(symbol);
  if (!reading.has(symbol)) send(symbol);
  return true;
}

/** Everything this page held, gone (signing out, erasing, restoring, another server): nothing reaches the next person. */
function forgetDrawings() {
  generation++;
  for (const timer of waiting.values()) window.clearTimeout(timer);
  waiting.clear();
  known.clear();
  unsaved.clear();
  removed.clear();
  reading.clear();
  applied.clear();
  based.clear();
  overfull.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener(DRAFTS_CLEARED, forgetDrawings);
  // Leaving within a change's moment still sends it.
  window.addEventListener('pagehide', () => {
    for (const [symbol, timer] of waiting) {
      window.clearTimeout(timer);
      // Too many to keep is refused anyway: what was drawn since the last save goes with the page.
      if (!keepable(known.get(symbol) ?? [])) continue;
      saveChartDrawingsOnLeave(symbol, known.get(symbol) ?? [], started(symbol));
    }
    waiting.clear();
  });
}
