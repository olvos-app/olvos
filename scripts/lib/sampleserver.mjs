// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The throwaway server whose pictures are published: only the one started here, and only while it shows sample data.
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';

/** A port nothing uses now. */
export const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** Resolves once `child` answers at `base` with the sample workspace; throws when it stopped, is late or holds data. */
export async function sampleReady(child, base, tries = 40) {
  let failed = null;
  child.once('error', error => (failed = error));
  for (let i = 0; i < tries; i++) {
    const answer = await fetch(`${base}/api/workspace`).catch(() => null);
    // Asked after the answer: another server on the same address makes this one stop.
    await wait(250);
    if (failed || child.exitCode !== null || child.signalCode !== null) {
      throw Error('The sample server stopped before it was ready.', { cause: failed });
    }
    if (!answer?.ok) continue;
    if ((await answer.json()).demo !== true) throw Error('The server shows something other than sample data.');
    return;
  }
  throw Error('The sample server took too long to start.');
}
