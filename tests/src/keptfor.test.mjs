// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning figures and synced choices kept in the browser are one person's (src/lib/keptfor.mjs). Synthetic values.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readDetail } from '../../src/lib/detail.mjs';
import {
  claim,
  deviceChoices,
  forget,
  KEPT_FOR,
  keptValue,
  known,
  nameRecent,
  ours,
  personal,
  RECENT_NAMED,
  take,
  whose,
} from '../../src/lib/keptfor.mjs';

/** A browser's storage, as the Storage interface offers it. */
function storage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    key: i => [...map.keys()][i] ?? null,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
    entries: () => Object.fromEntries(map),
  };
}
const SERVER = '';
const ADMIN = whose(SERVER, 'admin');
const MEMBER = whose(SERVER, 'p-synthetic');
const OTHER = whose('https://olvos.example', 'other');
const OFF = whose(SERVER, null);
const COPIES = {
  'olvos-planning': '{"start":424242}',
  'olvos-density': 'compact',
  'olvos-language': 'de',
  'olvos-preferences-unsaved': '1',
  'olvos-preferences-seen': '1',
  'olvos-markets-recent': '[{"symbol":"SYNTH"}]',
};
// Hold no figures: left as they are.
const OTHERS = {
  'olvos-named-views-v1': '{}',
  'olvos-page-layouts': '{}',
  'olvos-overview-layout-v4': '[]',
  'olvos-hidden': '1',
  'olvos-sidebar': 'open',
  'olvos-chart-styles-v2': '{}',
  'olvos-fx': '{}',
};

test('the same person keeps everything, an unsaved change included', () => {
  const kept = storage({ ...COPIES, ...OTHERS, [KEPT_FOR]: ADMIN });
  assert.equal(take(kept, ADMIN), false);
  assert.deepEqual(kept.entries(), { ...COPIES, ...OTHERS, [KEPT_FOR]: ADMIN });
});

test('another person signed in: the copies go, unread, and are named for them', () => {
  const kept = storage({ ...COPIES, ...OTHERS, [KEPT_FOR]: ADMIN });
  assert.equal(take(kept, MEMBER), true);
  assert.deepEqual(kept.entries(), { ...OTHERS, [KEPT_FOR]: MEMBER });
});

test('unnamed copies from before are removed at the first signed-in opening', () => {
  const kept = storage({ ...COPIES, ...OTHERS });
  assert.equal(take(kept, ADMIN), true);
  assert.deepEqual(kept.entries(), { ...OTHERS, [KEPT_FOR]: ADMIN });
});

test('with sign-in off, unnamed copies are the one person’s: kept and named', () => {
  const kept = storage({ ...COPIES, ...OTHERS });
  assert.equal(take(kept, OFF, { adopt: true }), false);
  assert.deepEqual(kept.entries(), { ...COPIES, ...OTHERS, [KEPT_FOR]: OFF });
});

test('with sign-in off, a member’s copies are not the admin’s', () => {
  const kept = storage({ ...COPIES, [KEPT_FOR]: MEMBER });
  assert.equal(take(kept, OFF, { adopt: true }), true);
  assert.deepEqual(kept.entries(), { [KEPT_FOR]: OFF });
});

test('turning sign-in on or off changes nothing for the admin, an unsaved change included', () => {
  assert.equal(OFF, ADMIN);
  const kept = storage({ ...COPIES, [KEPT_FOR]: OFF });
  assert.equal(take(kept, ADMIN), false);
  assert.equal(take(kept, OFF, { adopt: true }), false);
  assert.deepEqual(kept.entries(), { ...COPIES, [KEPT_FOR]: ADMIN });
});

test('another server is another person, even with the same id', () => {
  const kept = storage({ ...COPIES, [KEPT_FOR]: whose('https://one.example', 'admin') });
  assert.equal(take(kept, whose('https://two.example', 'admin')), true);
  assert.deepEqual(kept.entries(), { [KEPT_FOR]: whose('https://two.example', 'admin') });
});

test('only planning figures and synced choices are a person’s copies', () => {
  for (const key of Object.keys(COPIES)) assert.ok(personal(key), key);
  for (const key of Object.keys(OTHERS)) assert.ok(!personal(key), key);
  assert.ok(personal('olvos-pro-studies'));
});

test('nothing is removed unless the server says again that this person is signed in', async () => {
  const kept = storage({ ...COPIES, [KEPT_FOR]: MEMBER });
  const asked = [];
  // A late answer for the admin: the server now says the member is signed in.
  assert.equal(await claim(kept, ADMIN, { confirm: async now => (asked.push(now), false) }), false);
  assert.deepEqual(asked, [ADMIN]);
  assert.deepEqual(kept.entries(), { ...COPIES, [KEPT_FOR]: MEMBER });
  assert.equal(ours(kept), false, 'and this page neither reads nor writes them');
  assert.equal(keptValue(kept, 'olvos-planning'), null);
  // No answer at all is no agreement either.
  assert.equal(await claim(kept, ADMIN, { confirm: () => Promise.reject(Error('offline')) }), false);
  assert.deepEqual(kept.entries(), { ...COPIES, [KEPT_FOR]: MEMBER });
  // Agreed: removed, and the page's own from then on.
  assert.equal(await claim(kept, ADMIN, { confirm: async () => true }), true);
  assert.deepEqual(kept.entries(), { [KEPT_FOR]: ADMIN });
  assert.equal(ours(kept), true);
});

test('the same person, or sign-in off with unnamed copies, needs no second ask', async () => {
  const never = () => assert.fail('asked the server');
  const same = storage({ ...COPIES, [KEPT_FOR]: ADMIN });
  assert.equal(await claim(same, ADMIN, { confirm: never }), false);
  assert.deepEqual(same.entries(), { ...COPIES, [KEPT_FOR]: ADMIN });
  const off = storage({ ...COPIES });
  assert.equal(await claim(off, OFF, { adopt: true, confirm: never }), false);
  assert.deepEqual(off.entries(), { ...COPIES, [KEPT_FOR]: OFF });
});

test('a page whose person signed out elsewhere and was replaced reads and writes nothing of the next one’s', async () => {
  const kept = storage({ [KEPT_FOR]: ADMIN, 'olvos-planning': '{"start":1}', 'olvos-hidden-pages': 'assistant' });
  await claim(kept, ADMIN, { confirm: async () => true });
  assert.equal(keptValue(kept, 'olvos-hidden-pages'), 'assistant');
  // Another tab takes the browser for the member.
  take(kept, MEMBER);
  assert.equal(ours(kept), false);
  assert.equal(keptValue(kept, 'olvos-hidden-pages'), null);
  assert.equal(keptValue(kept, 'olvos-fx'), null, 'absent');
  kept.setItem('olvos-fx', '{}');
  assert.equal(keptValue(kept, 'olvos-fx'), '{}', 'what holds no one’s figures is read');
  assert.equal(known(), true);
});

test('a claim overtaken by a newer one on the same page removes nothing', async () => {
  const kept = storage({ ...COPIES, [KEPT_FOR]: MEMBER });
  let agree = () => {};
  const first = claim(kept, ADMIN, { confirm: () => new Promise(resolve => (agree = () => resolve(true))) });
  assert.equal(await claim(kept, MEMBER, { confirm: async () => true }), false);
  agree();
  assert.equal(await first, false);
  assert.deepEqual(kept.entries(), { ...COPIES, [KEPT_FOR]: MEMBER });
  assert.equal(ours(kept), true);
});

test('signing out removes the person’s copies and whose they were; the rest stays', () => {
  const kept = storage({ ...COPIES, ...OTHERS, [KEPT_FOR]: MEMBER });
  forget(kept);
  assert.deepEqual(kept.entries(), OTHERS);
});

test('a second person never reads the first one’s recent lookups, chart choices or detail level', async () => {
  const first = {
    'olvos-markets-recent': '[{"symbol":"SYNTH"}]',
    'olvos-pro-studies': '["RSI"]',
    'olvos-pro-periods': '{"RSI":[7,14,21]}',
    'olvos-detail': 'advanced',
  };
  const kept = storage({ ...first, [KEPT_FOR]: ADMIN });
  await claim(kept, ADMIN, { confirm: async () => true });
  for (const [key, value] of Object.entries(first)) assert.equal(keptValue(kept, key), value, key);
  assert.equal(readDetail(kept), 'advanced');
  // The second person signs in on this browser: until the server agrees, nothing is read or removed.
  await claim(kept, MEMBER, { confirm: async () => false });
  for (const key of Object.keys(first)) assert.equal(keptValue(kept, key), null, key);
  assert.equal(readDetail(kept), 'simple');
  // Agreed: removed unread.
  assert.equal(await claim(kept, MEMBER, { confirm: async () => true }), true);
  assert.deepEqual(kept.entries(), { [KEPT_FOR]: MEMBER });
});

test('signing out removes the recent lookups with the rest of the person’s copies', () => {
  const kept = storage({ 'olvos-markets-recent': '[{"symbol":"SYNTH"}]', 'olvos-sidebar': 'open', [KEPT_FOR]: ADMIN });
  forget(kept);
  assert.deepEqual(kept.entries(), { 'olvos-sidebar': 'open' });
});

test('a backup takes only this browser’s own choices, never a person’s copies', () => {
  const kept = storage({ ...COPIES, ...OTHERS, 'olvos-pro-studies': '["RSI"]', [KEPT_FOR]: MEMBER, other: '1' });
  assert.deepEqual(deviceChoices(kept), OTHERS);
  for (const key of Object.keys(deviceChoices(kept))) assert.ok(!personal(key), key);
  const blocked = {
    get length() {
      throw Error('blocked');
    },
  };
  assert.deepEqual(deviceChoices(blocked), {});
});

test('recent lookups kept before they were named are removed once, even with the browser already named', async () => {
  // Someone used Markets, then the member signed in: the browser is named for the member, the list is from before.
  const kept = storage({ 'olvos-markets-recent': '[{"symbol":"SYNTH"}]', 'olvos-sidebar': 'open', [KEPT_FOR]: MEMBER });
  assert.equal(nameRecent(kept), true);
  assert.equal(await claim(kept, MEMBER, { confirm: () => assert.fail('asked the server') }), false);
  assert.deepEqual(kept.entries(), { 'olvos-sidebar': 'open', [KEPT_FOR]: MEMBER, [RECENT_NAMED]: '1' });
  // Lists kept from then on stay, opening after opening.
  kept.setItem('olvos-markets-recent', '[{"symbol":"NEXT"}]');
  assert.equal(nameRecent(kept), false);
  await claim(kept, MEMBER, { confirm: async () => true });
  assert.equal(keptValue(kept, 'olvos-markets-recent'), '[{"symbol":"NEXT"}]');
  // Signing out removes the marker with the list.
  forget(kept);
  assert.deepEqual(kept.entries(), { 'olvos-sidebar': 'open' });
});

test('storage that fails and recovers never shows one person’s copies to the next', async () => {
  const flaky = (entries, broken) => {
    const kept = storage(entries);
    const guard =
      name =>
      (...args) => {
        if (broken.has(name)) throw Error('blocked');
        return kept[name](...args);
      };
    return { ...kept, getItem: guard('getItem'), setItem: guard('setItem'), removeItem: guard('removeItem') };
  };
  const deny = async () => false;
  for (const operation of ['getItem', 'setItem', 'removeItem']) {
    const broken = new Set([operation]);
    const kept = flaky({ ...COPIES, [KEPT_FOR]: ADMIN }, broken);
    // The admin's own page can't read it, or the member's can't take it.
    await claim(kept, operation === 'getItem' ? ADMIN : MEMBER, { confirm: async () => true });
    if (operation === 'setItem') assert.equal(ours(kept), true, 'emptied, so what is kept now is this page’s');
    if (operation === 'removeItem') assert.equal(ours(kept), false, 'still the admin’s');
    broken.clear();
    await claim(kept, operation === 'getItem' ? MEMBER : OTHER, { confirm: deny });
    assert.equal(ours(kept), false, operation);
    assert.equal(keptValue(kept, 'olvos-planning'), null, operation);
    await claim(kept, OTHER, { confirm: async () => true });
    assert.equal(ours(kept), true);
    take(kept, ADMIN);
    assert.equal(ours(kept), false, 'and whose they are is checked again');
  }
});
