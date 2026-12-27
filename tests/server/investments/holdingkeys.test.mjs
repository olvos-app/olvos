// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A holding whose ISIN is corrected keeps its page address, notes, targets and strategies, and gets them back on undo.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createAllocation, HOLDING_TARGETS_KEY } from '../../../server/investments/allocation.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createHoldingKeys } from '../../../server/investments/holdingkeys.mjs';
import { createHoldingNotes } from '../../../server/investments/holdingnotes.mjs';
import { createInstruments } from '../../../server/investments/instruments.mjs';
import { createStrategies } from '../../../server/investments/strategies.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { holdingAt, movedKeys, rekeyed } from '../../../shared/investments/instruments.mjs';
import { withStore } from '../../lib/store.mjs';

const holding = (key, metadataKeys, scopes) => ({ key, metadataKeys, scopes: scopes.map(k => ({ key: k })) });

test('an address names one holding: by its key, by the key its source gives, or by the positions last shown', () => {
  const own = holding('A', ['A'], ['p1']);
  const corrected = holding('B', ['A'], ['p2']);
  assert.equal(holdingAt([corrected, own], 'A'), own, 'the exact key comes first');
  assert.equal(holdingAt([corrected], 'A'), corrected);
  assert.equal(holdingAt([corrected, holding('C', ['A'], ['p3'])], 'A'), null, 'two could be meant');
  // Opened by its corrected key, then set back to the source: only the positions shown there still tell.
  assert.equal(holdingAt([own, corrected], 'Z'), null);
  assert.equal(holdingAt([own, corrected], 'Z', ['p1']), own);
  assert.equal(holdingAt([corrected], 'A', ['p1']), null, 'sold: never another holding in its place');
  assert.equal(holdingAt([own, corrected], 'Z', ['p1', 'p2']), null);
});

test('a key has moved only when every position went along, and an entry already there stays', () => {
  const before = new Map([
    ['p1', 'A'],
    ['p2', 'A'],
    ['p3', 'C'],
  ]);
  assert.deepEqual(movedKeys(before, new Map([...before, ['p1', 'B'], ['p2', 'B']])), [['A', 'B']]);
  assert.deepEqual(movedKeys(before, new Map([...before, ['p1', 'B']])), []);
  assert.deepEqual(movedKeys(before, new Map([...before, ['p1', 'B'], ['p2', 'D']])), []);
  assert.deepEqual(rekeyed({ A: 1, C: 2 }, [['A', 'B']]), { B: 1, C: 2 });
  assert.deepEqual(rekeyed({ A: 1, B: 2 }, [['A', 'B']]), { A: 1, B: 2 });
});

const facts = isin => ({
  isin,
  asOf: '2026-10-31',
  reference: 'Synthetic issuer factsheet',
  annualCharge: null,
  constituents: [],
  payments: [],
});

test('notes, targets and strategies follow a corrected ISIN for everyone, back again and through undo', () =>
  withStore(store => {
    store.save(demoWorkspace(new Date('2026-10-31T12:00:00Z')));
    const analytics = createAnalytics(store, { today: () => '2026-10-31' });
    const instruments = createInstruments(store);
    const keys = createHoldingKeys(store, analytics);
    const notes = createHoldingNotes(store);
    const allocation = createAllocation(store);
    const strategies = createStrategies(store, allocation);
    const member = { id: 'm1', role: 'member', mode: 'me' };
    const all = () => [...new Set(analytics.keysByPosition().values())];
    const [source, other] = all();
    const save = value =>
      keys.follow(() =>
        instruments.save({ keys: [source], facts: value, expectedRevision: instruments.get().revision }),
      );
    notes.save({ kind: 'holding', key: source, note: 'Mine' });
    asViewer(member, () => notes.save({ kind: 'holding', key: source, note: 'Theirs' }));
    const targets = { [source]: 60, [other]: 40 };
    const glide = { until: '2040-01-01', targets: { [source]: 100 } };
    allocation.save({ dimension: 'holding', targets, glide });
    strategies.save({ name: 'Growth', dimension: 'holding', targets });
    const keptUnder = () => {
      const [note] = Object.keys(notes.list().holdings);
      const theirs = asViewer(member, () => notes.list().holdings);
      const saved = allocation.get('holding');
      const [strategy] = strategies.get({ dimension: 'holding' }).strategies;
      assert.equal(notes.list().holdings[note].note, 'Mine');
      assert.equal(theirs[note]?.note, 'Theirs');
      assert.deepEqual([saved.targets[note], saved.targets[other]], [60, 40]);
      assert.equal(saved.glide.targets[note], 100);
      assert.equal(strategy.targets[note], 60);
      return note;
    };
    const edit = save(facts('US0000000002'));
    const corrected = all().find(key => key.includes('US0000000002'));
    assert.ok(corrected && corrected !== source);
    assert.equal(keptUnder(), corrected);
    save(null);
    assert.equal(keptUnder(), source);
    const again = save(facts('US0000000002'));
    assert.deepEqual(again.previous, edit.previous);
    keys.followUndo(() => instruments.undo({ previous: again.previous, expectedRevision: again.revision }));
    assert.equal(keptUnder(), source);
  }));

test('undoing a correction that joined two holdings gives the note back to its own', () =>
  withStore(store => {
    store.save(demoWorkspace(new Date('2026-10-31T12:00:00Z')));
    const analytics = createAnalytics(store, { today: () => '2026-10-31' });
    const instruments = createInstruments(store);
    const keys = createHoldingKeys(store, analytics);
    const notes = createHoldingNotes(store);
    const held = [...new Set(analytics.keysByPosition().values())].filter(key => JSON.parse(key).includes('Stock'));
    const correct = key =>
      keys.follow(() =>
        instruments.save({
          keys: [key],
          facts: facts('US0000000002'),
          expectedRevision: instruments.get().revision,
        }),
      );
    correct(held[0]);
    const joined = [...analytics.keysByPosition().values()].find(key => key.includes('US0000000002'));
    notes.save({ kind: 'holding', key: held[1], note: 'Mine' });
    const edit = correct(held[1]);
    assert.deepEqual(Object.keys(notes.list().holdings), [joined]);
    keys.followUndo(() => instruments.undo({ previous: edit.previous, expectedRevision: edit.revision }));
    assert.deepEqual(Object.keys(notes.list().holdings), [held[1]]);
    assert.equal(store.cache.get(HOLDING_TARGETS_KEY), null);
  }));

test('a closed trade keeps the tags of its holding after the ISIN they share is corrected', () =>
  withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(a => a.id === 'ibkr'),
      id: 'broker',
      source: { providerId: 'sample', connectionId: 'sample', externalAccountId: 'one', asOf: '2026-03-31T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    store.sources.put({ id: 'sample', providerId: 'sample' }, {});
    const lot = { symbol: 'EXA', name: 'Example', assetClass: 'Stock', isin: 'US0000000001', currency: 'USD' };
    store.sources.putDetails('sample', {
      version: 1,
      fetchedAt: '2026-03-31T09:00:00Z',
      positions: [{ ...lot, externalId: 'open', quantity: '1', invested: '100.00', pnl: '1.00' }],
      trades: [{ ...lot, externalId: 'sold', closedAt: '2026-03-01T10:00:00Z', invested: '100.00', pnl: '4.00' }],
      copies: [],
      activities: [],
      balances: [],
      coverage: {},
      warnings: [],
    });
    const analytics = createAnalytics(store, { today: () => '2026-04-01' });
    const instruments = createInstruments(store);
    const notes = createHoldingNotes(store);
    const [source] = analytics.keysByPosition().values();
    notes.save({ kind: 'holding', key: source, tags: ['Core'] });
    const tags = () => analytics.journal({ notes: notes.list() }).tags.map(row => row.tag);
    assert.deepEqual(tags(), ['Core']);
    createHoldingKeys(store, analytics).follow(() =>
      instruments.save({
        keys: [source],
        facts: facts('US0000000002'),
        expectedRevision: instruments.get().revision,
      }),
    );
    assert.equal(notes.list().holdings[source], undefined);
    assert.deepEqual(tags(), ['Core']);
  }));
