// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Drawings on a listing's price chart: kept on the server per person, checked on the way in, the oldest let go.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { validateBackup } from '../../../server/storage/backup.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import {
  CHART_DRAWINGS_KEY,
  chartDrawingsProblem,
  cleanDrawings,
  drawingId,
  drawingSymbol,
  MAX_DRAWINGS,
  withDrawings,
} from '../../../shared/markets/chartdrawings.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const line = {
  name: 'segment',
  points: [{ timestamp: 1_700_000_000_000, value: 101.5 }, { timestamp: 1_700_086_400_000 }],
};

const poster = store => {
  const call = localClient(createHandler(store));
  return (path, body) => call(`markets/${path}`, body);
};

test('only known tools with numeric points are kept, and nothing else rides along', () => {
  assert.deepEqual(cleanDrawings([{ ...line, colour: 'red', points: [{ ...line.points[0], note: 'x' }] }]), [
    { name: 'segment', points: [{ timestamp: 1_700_000_000_000, value: 101.5 }] },
  ]);
  assert.deepEqual(cleanDrawings([]), []);
  assert.equal(cleanDrawings([{ name: 'unknownTool', points: [] }]), null);
  assert.equal(cleanDrawings([{ name: 'segment', points: [{ value: '1' }] }]), null);
  assert.equal(cleanDrawings([{ name: 'segment', points: [{ value: Infinity }] }]), null);
  assert.equal(cleanDrawings(Array.from({ length: MAX_DRAWINGS + 1 }, () => line)), null);
  assert.equal(cleanDrawings({ name: 'segment' }), null);
  // A pen stroke has many points, but one listing's drawings stay small.
  const at = i => ({ timestamp: 1_700_000_000_000 + i * 60_000, value: 100 + i / 3 });
  const stroke = length => ({ name: 'brush', points: Array.from({ length }, (_, i) => at(i)) });
  assert.equal(cleanDrawings([stroke(600)])?.length, 1);
  assert.equal(cleanDrawings([stroke(1001)]), null, 'too many points in one drawing');
  assert.equal(cleanDrawings([stroke(600), stroke(600)]), null, 'two long strokes are more than one listing keeps');
});

test('symbols are plain listing names', () => {
  for (const ok of ['AAPL', 'VWCE.DE', '^GSPC', 'EURUSD=X', 'BRK-B']) assert.equal(drawingSymbol(ok), ok);
  for (const bad of ['', '__proto__', 'constructor', 'two words', 'a'.repeat(41), '<script>', 7, null]) {
    assert.equal(drawingSymbol(bad), null);
  }
});

test('the most recently drawn listings are kept; drawing nothing removes a listing', () => {
  let row = null;
  for (let i = 0; i < 305; i++) row = withDrawings(row, `L${i}`, [line], new Date(1_700_000_000_000 + i).toISOString());
  assert.equal(Object.keys(row.listings).length, 300);
  assert.ok(!row.listings.L0 && row.listings.L304);
  row = withDrawings(row, 'L304', [], new Date().toISOString());
  assert.ok(!row.listings.L304);
  assert.equal(chartDrawingsProblem(row), null);
  assert.match(chartDrawingsProblem({ listings: { 'two words': { at: 'x', drawings: [] } } }), /symbol/);
  assert.match(
    chartDrawingsProblem({ listings: { AAPL: { at: 'x', drawings: [{ name: 'nope', points: [] }] } } }),
    /read/,
  );
  assert.match(chartDrawingsProblem([]), /list/);
});

test('each person keeps their own drawings', async () => {
  await withStore(store => {
    const admin = { id: 'admin', role: 'admin', mode: 'household' };
    const member = { id: 'm1', role: 'member', mode: 'household' };
    asViewer(admin, () => store.cache.put(CHART_DRAWINGS_KEY, withDrawings(null, 'AAPL', [line], 'a')));
    assert.equal(
      asViewer(member, () => store.cache.get(CHART_DRAWINGS_KEY)),
      null,
    );
    asViewer(member, () => store.cache.put(CHART_DRAWINGS_KEY, withDrawings(null, 'MSFT', [line], 'b')));
    assert.deepEqual(Object.keys(asViewer(admin, () => store.cache.get(CHART_DRAWINGS_KEY)).listings), ['AAPL']);
    // A drawing is no figure: saving one doesn't drop the answers already worked out.
    const before = store.dataRevision();
    asViewer(admin, () => store.cache.put(CHART_DRAWINGS_KEY, withDrawings(null, 'AAPL', [line, line], 'c')));
    assert.equal(store.dataRevision(), before);
  });
});

test("the chart asks for and saves a listing's drawings", async () => {
  await withStore(async store => {
    const post = poster(store);
    assert.deepEqual((await post('drawings', { symbol: 'VWCE.DE' })).json, { drawings: [], at: null });
    assert.equal((await post('drawings/save', { symbol: 'VWCE.DE', drawings: [line] })).status, 200);
    assert.deepEqual((await post('drawings', { symbol: 'VWCE.DE' })).json.drawings, [line]);
    const saved = await post('drawings/save', { symbol: 'VWCE.DE', drawings: [line, line] });
    assert.deepEqual(saved.json.drawings, [line, line]);
    assert.deepEqual((await post('drawings', { symbol: 'VWCE.DE' })).json.drawings, [line, line]);
    await post('drawings/save', { symbol: 'VWCE.DE', drawings: [line] });
    assert.equal((await post('drawings/save', { symbol: 'SMPL', drawings: [line] })).status, 200);
    assert.deepEqual((await post('drawings', { symbol: 'SMPL' })).json.drawings, [line]);
    // Refused, as a 400 the browser can tell apart from a fault.
    assert.equal((await post('drawings', { symbol: 'two words' })).status, 400);
    assert.equal(
      (await post('drawings/save', { symbol: 'SMPL', drawings: [{ name: 'nope', points: [] }] })).status,
      400,
    );
    // Clearing removes the listing.
    await post('drawings/save', { symbol: 'SMPL', drawings: [] });
    assert.deepEqual(Object.keys(store.cache.get(CHART_DRAWINGS_KEY).listings), ['VWCE.DE']);
  });
});

test('two tabs saving one listing keep each other’s drawings, and a removal stays removed', async () => {
  await withStore(async store => {
    const at = day => ({ name: 'segment', points: [{ timestamp: day, value: 1 }, { timestamp: day + 1 }] });
    const [a, b, c] = [at(1), at(2), at(3)];
    const post = poster(store);
    const read = async () => (await post('drawings', { symbol: 'SYNTH' })).json;
    const ids = list => list.map(drawingId);
    // Both tabs read the empty listing; each adds its own drawing, the first save landing first.
    const start = await read();
    const one = await post('drawings/save', { symbol: 'SYNTH', drawings: [a], base: start.at, from: [] });
    assert.deepEqual(one.json.drawings, [a]);
    const two = await post('drawings/save', { symbol: 'SYNTH', drawings: [b], base: start.at, from: [] });
    assert.deepEqual(two.json.drawings, [a, b], 'the first tab’s drawing is kept');
    assert.deepEqual((await read()).drawings, [a, b]);
    // A tab that read [a, b] removes a while another, from the same copy, adds c: a stays removed, c is kept.
    const both = await read();
    await post('drawings/save', { symbol: 'SYNTH', drawings: [b], base: both.at, from: ids(both.drawings) });
    const added = await post('drawings/save', {
      symbol: 'SYNTH',
      drawings: [a, b, c],
      base: both.at,
      from: ids(both.drawings),
    });
    assert.deepEqual(added.json.drawings, [b, c], 'a removal elsewhere isn’t brought back');
    // Remove all from an older copy takes away only what that copy had.
    const now = await read();
    const cleared = await post('drawings/save', { symbol: 'SYNTH', drawings: [], base: both.at, from: ids([a, b]) });
    assert.deepEqual(cleared.json.drawings, [c]);
    assert.notEqual((await read()).at, now.at);
    // A save from the copy kept now replaces it, as does one naming no copy (an older page).
    const latest = await read();
    assert.deepEqual(
      (await post('drawings/save', { symbol: 'SYNTH', drawings: [a], base: latest.at, from: ids(latest.drawings) }))
        .json.drawings,
      [a],
    );
    assert.deepEqual((await post('drawings/save', { symbol: 'SYNTH', drawings: [b] })).json.drawings, [b]);
    // Two saves in one moment still get different marks.
    const first = await post('drawings/save', { symbol: 'SYNTH', drawings: [a] });
    const second = await post('drawings/save', { symbol: 'SYNTH', drawings: [a, b] });
    assert.notEqual(first.json.at, second.json.at);
  });
});

test('two tabs filling a listing past what it keeps: the later save is refused whole, nothing dropped', async () => {
  await withStore(async store => {
    const seg = n => ({ name: 'segment', points: [{ timestamp: n, value: n }] });
    const pen = (n, size) => ({
      name: 'brush',
      points: Array.from({ length: size }, (_, i) => ({ timestamp: n * 10_000 + i, value: i })),
    });
    const post = poster(store);
    const read = async symbol => (await post('drawings', { symbol })).json;
    for (const [first, second] of [
      [1001, 1002],
      [1002, 1001],
    ]) {
      const symbol = `FULL${first}`;
      const base = Array.from({ length: MAX_DRAWINGS - 1 }, (_, i) => seg(i));
      await post('drawings/save', { symbol, drawings: base });
      const copy = await read(symbol);
      const from = copy.drawings.map(drawingId);
      const one = await post('drawings/save', { symbol, drawings: [...base, seg(first)], base: copy.at, from });
      assert.equal(one.status, 200);
      const two = await post('drawings/save', { symbol, drawings: [...base, seg(second)], base: copy.at, from });
      assert.equal(two.status, 409);
      assert.equal(two.json.data.reason, 'full');
      // The answer carries the copy kept, so the page can show it; nothing of the refused save was written.
      assert.deepEqual(two.json.data.drawings, [...base, seg(first)]);
      const after = await read(symbol);
      assert.deepEqual(after.drawings, [...base, seg(first)]);
      assert.equal(after.at, one.json.at);
    }
    // A tab that also removes one makes room: both kept.
    const symbol = 'ROOM';
    const base = Array.from({ length: MAX_DRAWINGS - 1 }, (_, i) => seg(i));
    await post('drawings/save', { symbol, drawings: base });
    const copy = await read(symbol);
    const from = copy.drawings.map(drawingId);
    await post('drawings/save', { symbol, drawings: [...base, seg(2001)], base: copy.at, from });
    const roomy = await post('drawings/save', {
      symbol,
      drawings: [...base.slice(1), seg(2002)],
      base: copy.at,
      from,
    });
    assert.equal(roomy.status, 200);
    assert.deepEqual(roomy.json.drawings, [...base.slice(1), seg(2001), seg(2002)]);
    // Too large together (bytes, not count): refused the same way.
    const big = 'BYTES';
    await post('drawings/save', { symbol: big, drawings: [] });
    const empty = await read(big);
    assert.equal(
      (await post('drawings/save', { symbol: big, drawings: [pen(1, 900)], base: empty.at, from: [] })).status,
      200,
    );
    const heavy = await post('drawings/save', { symbol: big, drawings: [pen(2, 900)], base: empty.at, from: [] });
    assert.equal(heavy.status, 409);
    assert.equal((await read(big)).drawings.length, 1);
    // One tab past the limit on its own is refused as a bad request.
    assert.equal(
      (await post('drawings/save', { symbol, drawings: Array.from({ length: MAX_DRAWINGS + 1 }, (_, i) => seg(i)) }))
        .status,
      400,
    );
  });
});

test('a drawing’s id follows its tool and points, not extra fields or their order', () => {
  const base = { name: 'segment', points: [{ timestamp: 1, value: 2 }] };
  assert.equal(drawingId(base), drawingId({ name: 'segment', points: [{ value: 2, timestamp: 1, dataIndex: 7 }] }));
  assert.notEqual(drawingId(base), drawingId({ name: 'segment', points: [{ timestamp: 1, value: 3 }] }));
  assert.notEqual(drawingId(base), drawingId({ name: 'rayLine', points: [{ timestamp: 1, value: 2 }] }));
});

test('drawings go into backups and the export; a backup with drawings that cannot be read is refused', async () => {
  await withStore(store => {
    const admin = { id: 'admin', role: 'admin', mode: 'household' };
    const member = { id: 'm1', role: 'member', mode: 'household' };
    asViewer(admin, () => store.cache.put(CHART_DRAWINGS_KEY, withDrawings(null, 'AAPL', [line], 'a')));
    asViewer(member, () => store.cache.put(CHART_DRAWINGS_KEY, withDrawings(null, 'MSFT', [line], 'b')));
    assert.deepEqual(Object.keys(fullExport(store).chartDrawings.listings), ['AAPL']);
    const backup = () => ({
      format: 'olvos-complete-backup',
      version: 2,
      createdAt: '2026-01-05T10:00:00.000Z',
      ...store.backup.snapshot(false),
    });
    const whole = backup();
    assert.deepEqual(
      whole.cache
        .filter(row => row.id.startsWith(CHART_DRAWINGS_KEY))
        .map(row => row.id)
        .sort(),
      [CHART_DRAWINGS_KEY, `${CHART_DRAWINGS_KEY}@m1`],
    );
    assert.doesNotThrow(() => validateBackup(whole));
    for (const id of [CHART_DRAWINGS_KEY, `${CHART_DRAWINGS_KEY}@m1`]) {
      const broken = backup();
      const row = broken.cache.find(r => r.id === id).value.listings;
      row[Object.keys(row)[0]].drawings = [{ name: 'nope', points: [] }];
      assert.throws(() => validateBackup(broken), /Invalid/);
    }
  });
});
