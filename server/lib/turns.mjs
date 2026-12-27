// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One at a time per key: work that reads, waits and then writes never overlaps itself.

/** @returns {(key: string, work: () => Promise<any>) => Promise<any>} runs `work` once earlier work under its key ends */
export function createTurns() {
  const last = new Map();
  return (key, work) => {
    const turn = (last.get(key) ?? Promise.resolve()).then(work);
    // What failed is told to its own caller only; the next in line still runs.
    const settled = turn.then(
      () => {},
      () => {},
    );
    last.set(key, settled);
    void settled.then(() => last.get(key) === settled && last.delete(key));
    return turn;
  };
}
