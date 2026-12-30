// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A sheet handing over to another: opens once the first is gone, never over it, and never after being cancelled.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handOver } from '../../src/lib/handoff.mjs';

/** A fake frame clock: each frame moves time on by 16 ms. */
function clock() {
  let at = 0;
  let queue = [];
  return {
    frame: run => queue.push(run),
    now: () => at,
    /** Time passes with no frame, as in a tab in the background. */
    wait: ms => (at += ms),
    /** Runs frames until nothing is waiting or `max` frames have passed. */
    run(max = 1000) {
      for (let i = 0; i < max && queue.length; i++) {
        const due = queue;
        queue = [];
        at += 16;
        for (const run of due) run();
      }
    },
  };
}

test('opens once, only after the first sheet is gone', () => {
  const c = clock();
  let gone = false;
  let opened = 0;
  handOver({ clear: () => gone, open: () => opened++, frame: c.frame, now: c.now });
  c.run(20);
  assert.equal(opened, 0);
  gone = true;
  c.run();
  assert.equal(opened, 1);
});

test('a first sheet still there past the limit opens nothing and aborts', () => {
  const c = clock();
  let opened = 0;
  let aborted = 0;
  handOver({ clear: () => false, open: () => opened++, abort: () => aborted++, frame: c.frame, now: c.now });
  c.run();
  assert.equal(opened, 0);
  assert.equal(aborted, 1);
});

test('a sheet that clears after the limit has passed still opens nothing later', () => {
  const c = clock();
  let gone = false;
  let opened = 0;
  handOver({ clear: () => gone, open: () => opened++, frame: c.frame, now: c.now, limit: 100 });
  c.run(20);
  gone = true;
  c.run();
  assert.equal(opened, 0);
});

test('cancelled while waiting, or between clearing and opening, opens nothing', () => {
  for (const clearsFirst of [false, true]) {
    const c = clock();
    let opened = 0;
    const cancel = handOver({ clear: () => clearsFirst, open: () => opened++, frame: c.frame, now: c.now });
    c.run(1);
    cancel();
    c.run();
    assert.equal(opened, 0);
  }
});

test('something opening while the page settles stops the opening; it opens once that has gone, within the limit', () => {
  for (const at of [1, 2]) {
    const c = clock();
    let blocked = false;
    let frames = 0;
    let opened = 0;
    const frame = run =>
      c.frame(() => {
        frames++;
        // Clear on the first check, then something opens in the first or second settling frame.
        if (frames === 1 + at) blocked = true;
        run();
      });
    handOver({ clear: () => !blocked, open: () => opened++, frame, now: c.now });
    c.run(10);
    assert.equal(opened, 0, `blocked in settling frame ${at}`);
    blocked = false;
    c.run();
    assert.equal(opened, 1, `opened once after it went, frame ${at}`);
  }
});

test('something that opens while the page settles and stays past the limit: nothing opens, and it aborts', () => {
  const c = clock();
  let frames = 0;
  let opened = 0;
  let aborted = 0;
  const frame = run =>
    c.frame(() => {
      frames++;
      run();
    });
  handOver({ clear: () => frames < 2, open: () => opened++, abort: () => aborted++, frame, now: c.now });
  c.run();
  assert.equal(opened, 0);
  assert.equal(aborted, 1);
});

test('cancelled in either settling frame, it opens nothing', () => {
  for (const at of [2, 3]) {
    const c = clock();
    let frames = 0;
    let opened = 0;
    let cancel = () => {};
    const frame = run =>
      c.frame(() => {
        frames++;
        if (frames === at) cancel();
        run();
      });
    cancel = handOver({ clear: () => true, open: () => opened++, frame, now: c.now });
    c.run();
    assert.equal(opened, 0, `cancelled in frame ${at}`);
  }
});

test('nothing opens after the limit, however the time passed', () => {
  // Before the first frame, before a settling one, and with the sheet gone only between two frames.
  for (const [frames, gone] of [
    [0, true],
    [1, true],
    [2, true],
    [2, false],
  ]) {
    const c = clock();
    let clear = gone;
    let opened = 0;
    let aborted = 0;
    const input = { clear: () => clear, open: () => opened++, abort: () => aborted++, limit: 100 };
    handOver({ ...input, frame: c.frame, now: c.now });
    c.run(frames);
    c.wait(100);
    clear = true;
    c.run();
    assert.deepEqual([opened, aborted], [0, 1], `after ${frames} frames`);
  }
});
