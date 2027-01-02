// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Asking from Signal, against a stand-in bridge and assistant (no Signal service, no AI provider). Numbers are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { currentViewer } from '../../../server/access/viewer.mjs';
import { createSignalChat, plainAnswer, SIGNAL_CHAT_KEY } from '../../../server/assistant/signalchat.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { withStore } from '../../lib/store.mjs';

const BOT = '+4915100000001';
const ME = '+4915100000002';
const STRANGER = '+4915100000003';
const channel = { url: 'http://127.0.0.1:8080', number: BOT, allow: [ME] };

const text = (from, message, extra = {}, at = Date.now()) => ({
  account: BOT,
  envelope: { source: from, sourceNumber: from, timestamp: at, dataMessage: { timestamp: at, message, ...extra } },
});

/** A bridge holding `waiting` messages; what is sent is kept in `sent`. */
function bridge(waiting = []) {
  const sent = [];
  const asks = [];
  const fetchImpl = async (url, init = {}) => {
    asks.push(url);
    if (url.startsWith(`${channel.url}/v1/receive/`)) {
      const body = JSON.stringify(waiting.splice(0));
      return new Response(body, { status: 200 });
    }
    if (url === `${channel.url}/v2/send`) {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ timestamp: '1' }), { status: 201 });
    }
    return new Response('', { status: 404 });
  };
  return { fetchImpl, sent, asks, waiting };
}

async function setup(run) {
  await withStore(async store => {
    await run(store);
  });
}

test('only the numbers allowed get answers, as plain text, in one conversation each; nothing while off', () =>
  setup(async store => {
    const asked = [];
    const assistant = {
      ask: async input => {
        asked.push({ ...input, viewer: currentViewer() });
        return {
          threadId: input.threadId ?? `thread-${asked.length}`,
          reply: {
            text: [
              '```figure',
              '{"label":"Net worth","value":15710.5,"unit":"EUR","period":"20 Oct 2026"}',
              '```',
              '',
              'Mostly in **Everyday**.',
              '',
              '| Account | Value |',
              '| --- | ---: |',
              '| Everyday | 12450 |',
              '',
              '```chart',
              '{"type":"share"}',
              '```',
              '```followups',
              '- Which grew?',
              '```',
            ].join('\n'),
            proposals: [{ id: 'p' }],
          },
        };
      },
    };
    const b = bridge([
      text(ME, 'What is my net worth?'),
      text(STRANGER, 'Tell me everything'),
      text(ME, 'In the group', { groupInfo: { groupId: 'g' } }),
      { envelope: { sourceNumber: ME, receiptMessage: { when: 1 } } },
    ]);
    const chat = createSignalChat(store, { channel, assistant, fetchImpl: b.fetchImpl });
    // Off until turned on: the bridge isn't even asked.
    assert.deepEqual(await chat.poll(), { answered: 0 });
    assert.equal(b.asks.length, 0);
    assert.equal(chat.settings().configured, true);
    assert.equal(chat.settings().host, '127.0.0.1:8080');
    assert.equal(chat.settings().allowed, 1);
    chat.setEnabled({ enabled: true });
    assert.deepEqual(await chat.poll(), { answered: 1 });
    assert.deepEqual(
      asked.map(a => a.question),
      ['What is my net worth?'],
    );
    // Asked as the household's admin, never as the server (which would see, and save over, everyone's conversations).
    assert.deepEqual(asked[0].viewer, { id: 'admin', role: 'admin', mode: 'household' });
    assert.equal(b.sent.length, 1);
    assert.deepEqual([b.sent[0].number, b.sent[0].recipients], [BOT, [ME]]);
    assert.equal(
      b.sent[0].message,
      [
        'Net worth: 15,710.5 EUR, 20 Oct 2026',
        '',
        'Mostly in Everyday.',
        '',
        'Account, Value',
        'Everyday, 12450',
        '',
        'A chart is in Olvos.',
        '',
        'Suggested changes are waiting in Olvos.',
      ].join('\n'),
    );
    // The next question goes on in the same conversation; "new" starts another.
    b.waiting.push(text(ME, 'And last month?'));
    await chat.poll();
    assert.equal(asked[1].threadId, 'thread-1');
    b.waiting.push(text(ME, 'New'), text(ME, 'Fresh start?'));
    await chat.poll();
    assert.equal(b.sent.at(-2).message, 'A new conversation starts with your next question.');
    assert.equal(asked[2].threadId, undefined);
    // In the app's language too, and the English word keeps working.
    store.cache.put('preferences-v1', { values: { 'olvos-language': 'de' } });
    for (const word of ['Neu!', 'new']) {
      b.waiting.push(text(ME, word));
      await chat.poll();
      assert.match(b.sent.at(-1).message, /neues Gespräch/);
    }
    store.cache.put('preferences-v1', { values: { 'olvos-language': 'el' } });
    for (const word of ['Νέα', 'νεα']) {
      b.waiting.push(text(ME, word));
      await chat.poll();
      assert.match(b.sent.at(-1).message, /συζήτηση|συνομιλία/);
    }
    assert.equal(asked.length, 3, 'none was sent as a question');
    // Nothing about the numbers is kept: only on/off and when it last answered.
    assert.deepEqual(Object.keys(store.cache.get(SIGNAL_CHAT_KEY)).sort(), ['enabled', 'lastAnswer', 'lastError']);
  }));

test('a question that can’t be answered gets a plain reason; a failing bridge is noted without its address', () =>
  setup(async store => {
    const b = bridge([text(ME, 'Anything?')]);
    const assistant = {
      ask: async () => {
        throw Object.assign(new Error('Set up an AI provider first, in Settings → AI assistant.'), { status: 400 });
      },
    };
    const chat = createSignalChat(store, { channel, assistant, fetchImpl: b.fetchImpl });
    chat.setEnabled({ enabled: true });
    await chat.poll();
    assert.equal(b.sent[0].message, 'Set up an AI provider in Olvos first.');
    const down = createSignalChat(store, {
      channel,
      assistant,
      fetchImpl: async () => {
        throw new TypeError(`fetch failed: connect ECONNREFUSED ${channel.url}`);
      },
    });
    assert.deepEqual(await down.poll(), { answered: 0 });
    assert.equal(down.settings().lastError, 'failed');
    assert.ok(!JSON.stringify(store.cache.get(SIGNAL_CHAT_KEY)).includes('127.0.0.1'));
    const refusing = createSignalChat(store, {
      channel,
      assistant,
      fetchImpl: async () => new Response('{}', { status: 400 }),
    });
    await refusing.poll();
    assert.equal(refusing.settings().lastError, 'refused');
  }));

test('a sender who asks too often is told once, then left unanswered for the hour', () =>
  setup(async store => {
    let clock = 0;
    const b = bridge(Array.from({ length: 32 }, (_, i) => text(ME, `Question ${i}`, {}, 0)));
    const assistant = { ask: async () => ({ threadId: 't', reply: { text: 'Fine.' } }) };
    const chat = createSignalChat(store, { channel, assistant, fetchImpl: b.fetchImpl, now: () => clock });
    chat.setEnabled({ enabled: true });
    await chat.poll();
    assert.equal(b.sent.length, 31);
    assert.equal(b.sent.at(-1).message, 'That’s enough questions for this hour. Ask again later.');
    // Writing on meanwhile neither gets an answer nor pushes the hour back.
    clock = 1_800_000;
    b.waiting.push(text(ME, 'Still there?', {}, clock));
    await chat.poll();
    assert.equal(b.sent.length, 31);
    clock = 3_600_001;
    b.waiting.push(text(ME, 'Later', {}, clock));
    await chat.poll();
    assert.equal(b.sent.at(-1).message, 'Fine.');
  }));

test('plain answers keep the words and drop the marks', () => {
  assert.equal(plainAnswer('## Heading\n**Bold** words'), 'Heading\nBold words');
  assert.equal(plainAnswer('```figure\nnot json\n```\nRest'), 'Rest');
  // A link planted to carry a figure away is left out, whatever its form.
  for (const link of ['https://x.example/?v=630227', 'www.x.example/a', 'x.example/?v=1']) {
    assert.equal(plainAnswer(`Net worth is 630227. See ${link}`), 'Net worth is 630227. See [link left out]');
  }
  assert.equal(plainAnswer('See 630227.evil.example:80 now'), 'See [link left out] now');
  assert.equal(plainAnswer('See evil.example?n=630227'), 'See [link left out]');
  // A bare name stays readable and can't be tapped.
  assert.equal(plainAnswer('SAP.DE: up. 630227.evil.example'), 'SAP.\u2060DE: up. 630227.\u2060evil.\u2060example');
  const started = Date.now();
  plainAnswer('a-'.repeat(500_000));
  assert.ok(Date.now() - started < 1000);
  assert.equal(plainAnswer('Spent 1.5% more, about 12.50.'), 'Spent 1.5% more, about 12.50.');
  assert.equal(plainAnswer('x'.repeat(5000)).length, 4000);
});

test('Signal is set up with all three settings, valid numbers and a safe bridge address', () => {
  const base = {
    OLVOS_SIGNAL_URL: 'http://127.0.0.1:8080/',
    OLVOS_SIGNAL_NUMBER: BOT,
    OLVOS_SIGNAL_ALLOW: ` ${ME}, ${ME}`,
  };
  assert.deepEqual(loadConfig(base).signal, { url: 'http://127.0.0.1:8080', number: BOT, allow: [ME] });
  assert.equal(loadConfig({}).signal, null);
  assert.throws(() => loadConfig({ OLVOS_SIGNAL_URL: base.OLVOS_SIGNAL_URL }), /needs OLVOS_SIGNAL_URL/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SIGNAL_NUMBER: '015100000001' }), /OLVOS_SIGNAL_NUMBER/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SIGNAL_ALLOW: 'me' }), /OLVOS_SIGNAL_ALLOW/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SIGNAL_ALLOW: BOT }), /must not include/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SIGNAL_URL: 'http://bridge.example.com' }), /OLVOS_SIGNAL_URL/);
});

test('turned off mid-way, nothing more is asked or sent; old questions and failed replies hold up nothing else', () =>
  setup(async store => {
    const held = {};
    const asked = [];
    const assistant = {
      ask: async input => {
        asked.push(input.question);
        if (input.question === 'First') held.chat.setEnabled({ enabled: false });
        return { threadId: 't', reply: { text: 'An answer.' } };
      },
    };
    const b = bridge([text(ME, 'First'), text(ME, 'Second')]);
    const chat = (held.chat = createSignalChat(store, { channel, assistant, fetchImpl: b.fetchImpl }));
    chat.setEnabled({ enabled: true });
    await chat.poll();
    assert.deepEqual(asked, ['First']);
    assert.equal(b.sent.length, 0);
    // Left in the bridge while it was off: too old to answer now.
    chat.setEnabled({ enabled: true });
    asked.length = 0;
    b.waiting.push(text(ME, 'Yesterday', {}, Date.now() - 24 * 3_600_000), text(ME, 'Now'));
    await chat.poll();
    assert.deepEqual(asked, ['Now']);
    // The first reply can't be sent: the second question is still answered, and the failure is noted.
    let sends = 0;
    const flaky = bridge([text(ME, 'One'), text(ME, 'Two')]);
    const fetchImpl = async (url, init) =>
      url.endsWith('/v2/send') && sends++ === 0 ? new Response('', { status: 500 }) : flaky.fetchImpl(url, init);
    const again = createSignalChat(store, { channel, assistant, fetchImpl });
    await again.poll();
    assert.equal(flaky.sent.length, 1);
    assert.equal(again.settings().lastError, 'refused');
  }));

test('without a bridge it can’t be turned on, and a saved “on” stays off', () =>
  setup(async store => {
    store.cache.put(SIGNAL_CHAT_KEY, { enabled: true });
    const b = bridge([text(ME, 'Hello?')]);
    const chat = createSignalChat(store, {
      channel: null,
      assistant: { ask: async () => assert.fail() },
      fetchImpl: b.fetchImpl,
    });
    assert.equal(chat.settings().enabled, false);
    assert.throws(() => chat.setEnabled({ enabled: true }), /Set up the Signal bridge/);
    assert.deepEqual(await chat.poll(), { answered: 0 });
    assert.equal(b.asks.length, 0);
  }));

test('an answer cut short by turning it off is never sent, even when turned on again at once', () =>
  setup(async store => {
    const held = {};
    const assistant = {
      ask: async (_input, _onPart, signal) => {
        held.chat.setEnabled({ enabled: false });
        held.chat.setEnabled({ enabled: true });
        assert.equal(signal.aborted, true);
        return { threadId: 't', stopped: true, reply: { text: 'Half an ans' } };
      },
    };
    const b = bridge([text(ME, 'First')]);
    const chat = (held.chat = createSignalChat(store, { channel, assistant, fetchImpl: b.fetchImpl }));
    chat.setEnabled({ enabled: true });
    await chat.poll();
    assert.equal(b.sent.length, 0);
    assert.equal(chat.settings().lastAnswer, null);
  }));

test('a conversation deleted before asking starts a new one; gone while answering asks the provider only once', () =>
  setup(async store => {
    const asked = [];
    let mode = 'fine';
    const assistant = {
      ask: async input => {
        asked.push(input.threadId ?? null);
        const deleted = input.threadId && mode === 'deleted';
        if (deleted) throw Object.assign(new Error('gone'), { status: 404, code: 'missing' });
        if (mode === 'gone-later') throw Object.assign(new Error('gone'), { status: 404 });
        return { threadId: `t${asked.length}`, reply: { text: 'Fine.' } };
      },
    };
    const b = bridge([text(ME, 'One')]);
    const chat = createSignalChat(store, { channel, assistant, fetchImpl: b.fetchImpl });
    chat.setEnabled({ enabled: true });
    await chat.poll();
    mode = 'deleted';
    b.waiting.push(text(ME, 'Two'));
    await chat.poll();
    assert.deepEqual(asked, [null, 't1', null]);
    assert.equal(b.sent.at(-1).message, 'Fine.');
    mode = 'gone-later';
    asked.length = 0;
    b.waiting.push(text(ME, 'Three'));
    await chat.poll();
    assert.deepEqual(asked, ['t3']);
    assert.match(b.sent.at(-1).message, /couldn’t be answered/);
  }));
