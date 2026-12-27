// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sorting with the person's AI provider: only shortened names of money spent are sent, answers fill only rows
// without a category and must be the app's own; off without a provider or in the sample workspace. Synthetic data.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ASSISTANT_KEY, createAssistant } from '../../../server/assistant/assistant.mjs';
import { createAutoCategory, parseAnswer } from '../../../server/cashflow/autocategory.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { withStore as inStore } from '../../lib/store.mjs';

const tx = (id, description, extra = {}) => ({
  id,
  accountId: 'cash',
  date: '2026-10-01',
  description,
  amount: '10.00',
  kind: 'Expense',
  category: 'Uncategorized',
  externalId: id,
  ...extra,
});

test('an answer is read whatever it is wrapped in, and nothing is made of a broken one', () => {
  assert.deepEqual(parseAnswer('Here you go:\n```json\n{"1": "Shopping", "2": "Health"}\n```'), {
    1: 'Shopping',
    2: 'Health',
  });
  assert.deepEqual(parseAnswer('I cannot help with that.'), {});
  assert.deepEqual(parseAnswer('{"1": "Shopping"'), {});
});

const account = {
  id: 'cash',
  name: 'Everyday',
  institution: 'Example Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount: '100.00',
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
};
// Where the assistant's provider would send a question, as server/assistant/assistant.mjs gives it.
const example = { id: 'example', name: 'Example AI', base: 'https://ai.example.org/v1', model: 'small' };
/** Switch sorting on for the destination the status shows, as the Settings switch does. */
const switchOn = auto => auto.setEnabled(true, auto.status().provider?.key);
async function withStore(run) {
  await inStore(async store => {
    // A workspace of one's own: the sample one is never sent anywhere.
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    await run(store);
  });
}

test('unknown merchants are learnt from the provider; rules, hand choices, money in and transfers are left alone', async () => {
  await withStore(async store => {
    store.transactions.replaceAll([
      tx('a', 'VELMO KLIN NORDTOR 4111111111111111'),
      tx('b', 'VELMO KLIN OSTRIN 4111111111112222'),
      tx('c', 'ZORBLAT STUDIO'),
      tx('d', 'ZORBLAT STUDIO', { category: 'Travel', categoryManual: true }),
      tx('e', 'QUUX INBOUND LTD', { kind: 'Income' }),
      tx('f', 'MYSTERYCODE XJ'),
      tx('g', 'FRIENDLY PERSON NAME', { bankCode: 'PMNT-ICDT-ESCT' }),
      // A card payment that shares its first word with a transfer's party: the whole name stays in.
      tx('w', 'FRIENDLY SHOPFRONT', { bankCode: 'PMNT-CCRD-POSD' }),
      // One short word must not sweep up every line that merely contains it.
      tx('h', 'BARQ'),
      tx('i', 'EMBARQUE TRAVEL CLUB'),
      // Two shops that only share a first word are not one name to ask about, and an instant transfer names a person.
      tx('k', 'CASA BLIMTOR'),
      tx('l', 'CASA DEL TORVO'),
      tx('m', 'IRIS MARIA SAMPLENAME 123456'),
      // A full-width digit is a digit: the word is a code, not part of the name.
      tx('n', 'TOKYOSHOP REF１２３４ BRANCH'),
      tx('o', 'CONSTRUCTOR'),
      // The same person's transfer in other shapes: a word in front, Greek letters, the name as the counterparty.
      tx('p', 'PAYMENT IRIS NIKOS OTHERNAME 99'),
      tx('q', 'ΙΡΙΣ ELENI THIRDNAME'),
      tx('r', 'IRIS YANNIS FOURTHNAME 77', { counterparty: 'Yannis Fourthname' }),
      tx('u', 'LEFTOUT PLACE'),
    ]);
    const categories = createCategorization(store);
    categories.saveRules([{ text: 'embarque', category: 'Travel' }]);
    categories.apply();
    const asked = [];
    let ready = true;
    let reply = user => {
      const answer = {};
      for (const line of user.split('\n')) {
        const [, n, name] = /^(\d+)\. (.+)$/.exec(line);
        // One it says nothing about: left out of the answer.
        if (/leftout/.test(name)) continue;
        // A made-up category and a transfer are refused.
        answer[n] = /velmo klin/.test(name)
          ? 'Personal care'
          : /zorblat/.test(name)
            ? 'Entertainment'
            : /mysterycode/.test(name)
              ? 'Internal transfer'
              : /^barq$/.test(name)
                ? 'Food & drink'
                : /casa blimtor/.test(name)
                  ? 'Food & drink'
                  : /casa del/.test(name)
                    ? 'Shopping'
                    : 'Pets and more';
      }
      return `Sure:\n${JSON.stringify(answer)}`;
    };
    const assistant = {
      available: () => ready,
      destination: () => (ready ? example : null),
      complete: async ({ system, user }) => {
        asked.push({ system, user });
        return reply(user);
      },
    };
    const auto = createAutoCategory({ store, categories, assistant, now: () => new Date('2026-10-02T08:00:00Z') });
    const byId = () => Object.fromEntries(store.transactions.all().map(t => [t.id, t.category]));
    const rulesBefore = categories.rules().length;

    switchOn(auto);
    const result = await auto.run();
    assert.equal(result.status, 'done');
    assert.equal(byId().a, 'Personal care');
    assert.equal(byId().b, 'Personal care', 'the whole group');
    assert.equal(byId().c, 'Entertainment');
    assert.equal(byId().d, 'Travel', 'sorted by hand: untouched');
    assert.equal(byId().f, 'Uncategorized', 'a transfer is never the provider’s to give');
    assert.equal(byId().h, 'Food & drink');
    assert.equal(byId().i, 'Travel', 'a rule wins, and a learnt name is no substring match');
    assert.equal(categories.rules().length, rulesBefore, 'no rule is made or pushed out');
    assert.equal(auto.status().learned, 5);
    assert.equal(asked.length, 1);
    assert.doesNotMatch(
      asked[0].user,
      /10\.00|2026-10-01|4111|quux|friendly|maria|samplename|nikos|eleni|yannis|othername|１|\b(in|out)\b/i,
    );
    assert.equal(byId().k, 'Food & drink', 'asked by its own two words, not the shared first one');
    assert.equal(byId().l, 'Shopping');
    assert.equal(byId().o, 'Uncategorized', 'a name that is also a built-in word is still only a name');
    assert.match(asked[0].user, /^\d+\. leftout place$/m);
    assert.doesNotMatch(asked[0].user, /^\d+\. casa$/m);
    assert.match(asked[0].user, /^\d+\. velmo klin$/m);
    assert.equal(auto.status().last.sorted, result.sorted);

    assert.equal((await auto.run()).status, 'nothing', 'the ones it left unplaced included');
    assert.equal(asked.length, 1);
    assert.equal((await auto.run({ force: true })).status, 'done');
    assert.equal(asked.length, 2);

    store.transactions.replaceAll([...store.transactions.all(), tx('j', 'NEWPLACE GRILL'), tx('v', 'BARQ HOLIDAYS')]);
    categories.apply();
    const real = reply;
    reply = () => 'I would rather not.';
    assert.equal((await auto.run()).status, 'failed');
    reply = real;
    assert.equal((await auto.run()).status, 'done', 'asked again once it answers');
    assert.equal(byId().h, 'Food & drink');
    assert.equal(byId().v, 'Uncategorized');

    auto.forget();
    assert.equal(byId().a, 'Uncategorized');
    assert.equal(byId().d, 'Travel');
    assert.equal(byId().i, 'Travel');
    assert.equal(auto.status().learned, 0);

    const before = asked.length;
    auto.setEnabled(false);
    assert.equal((await auto.run({ force: true })).status, 'off');
    switchOn(auto);
    store.save({ version: 1, demo: true, accounts: [account], transactions: store.transactions.all() });
    assert.equal((await auto.run({ force: true })).status, 'off');
    ready = false;
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(asked.length, before);
  });
});

test('switched off while the provider answers: nothing is kept; and a day has a limit', async () => {
  await withStore(async store => {
    store.transactions.replaceAll([tx('a', 'VELMO KLIN OSTRIN')]);
    const categories = createCategorization(store);
    categories.apply();
    const switches = [];
    let calls = 0;
    let flip = true;
    const assistant = {
      available: () => true,
      destination: () => example,
      complete: async () => {
        calls++;
        if (flip) switches[0](false);
        // Afterwards an answer that is no category, so the merchant stays open for the next forced question.
        return flip ? '{"1": "Personal care"}' : '{"1": "No such category"}';
      },
    };
    const auto = createAutoCategory({ store, categories, assistant, now: () => new Date('2026-10-02T08:00:00Z') });
    switches.push(auto.setEnabled);
    switchOn(auto);
    assert.equal((await auto.run()).status, 'off');
    assert.equal(auto.status().enabled, false, 'the switch stays as the person left it');
    assert.equal(store.transactions.all()[0].category, 'Uncategorized');
    flip = false;
    switchOn(auto);
    for (let i = 0; i < 20; i++) await auto.run({ force: true });
    assert.equal(calls, 12, 'twelve questions a day at most, the one before included');
    assert.equal((await auto.run({ force: true })).status, 'later');
  });
});

test('sorting stays off until it is switched on, for the destination shown then; rules keep sorting meanwhile', async () => {
  await withStore(async store => {
    store.transactions.replaceAll([tx('a', 'ZORBLAT STUDIO'), tx('b', 'EMBARQUE TRAVEL CLUB')]);
    const categories = createCategorization(store);
    categories.saveRules([{ text: 'embarque', category: 'Travel' }]);
    categories.apply();
    const other = { id: 'other', name: 'Other AI', base: null, model: 'large' };
    let to = example;
    const changed = [];
    const asked = [];
    const assistant = {
      available: () => to !== null,
      destination: () => to,
      onChange: listener => changed.push(listener),
      complete: async ({ user }) => {
        asked.push(user);
        return '{"1": "Entertainment"}';
      },
    };
    const auto = createAutoCategory({ store, categories, assistant, now: () => new Date('2026-10-02T08:00:00Z') });
    const byId = () => Object.fromEntries(store.transactions.all().map(t => [t.id, t.category]));
    /** The assistant's settings change, as configure() reports it. */
    const move = next => {
      to = next;
      for (const listener of changed) listener();
    };

    // A provider set up for the assistant sends nothing on its own, and the status names where names would go.
    const first = auto.status();
    assert.equal(first.enabled, false);
    assert.equal(first.available, true);
    assert.equal(first.provider.name, 'Example AI');
    assert.equal((await auto.run()).status, 'off');
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(asked.length, 0);
    assert.equal(byId().b, 'Travel', 'rules sort without it');
    assert.equal(byId().a, 'Uncategorized');

    // A yes for a destination no longer in use is refused, and grants nothing.
    assert.throws(() => auto.setEnabled(true, undefined), { status: 409 });
    move(other);
    assert.throws(() => auto.setEnabled(true, first.provider.key), { status: 409 });
    assert.equal(auto.status().enabled, false);
    move(example);

    switchOn(auto);
    assert.equal(auto.status().enabled, true);
    assert.equal((await auto.run()).status, 'done');
    assert.equal(asked.length, 1);
    assert.equal(byId().a, 'Entertainment');

    // Another provider, then back: the yes was withdrawn on the way and doesn't come back.
    move(other);
    move(example);
    assert.equal(auto.status().enabled, false);
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(asked.length, 1);

    // The same provider at another address, or with another model, is another destination.
    switchOn(auto);
    move({ ...example, base: 'https://elsewhere.example.net/v1' });
    move(example);
    assert.equal(auto.status().enabled, false);
    switchOn(auto);
    move({ ...example, model: 'other-model' });
    assert.equal(auto.status().enabled, false);
    move(example);

    // Removed: nothing to say yes to, and the yes given before is gone.
    switchOn(auto);
    move(null);
    assert.throws(() => switchOn(auto), { status: 409 });
    move(example);
    assert.equal(auto.status().enabled, false);

    // Switched off: no further questions.
    switchOn(auto);
    auto.setEnabled(false);
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(asked.length, 1);
  });
});

test('a saved switch that doesn’t say it was chosen is off', async () => {
  for (const enabled of [true, false]) {
    await withStore(async store => {
      store.transactions.replaceAll([tx('a', 'ZORBLAT STUDIO')]);
      // As versions before 0.1.0 kept it: on by default, written back after the first run.
      store.cache.put('auto-category-v1', { enabled, asked: [], last: null, day: null });
      const categories = createCategorization(store);
      categories.apply();
      let calls = 0;
      const assistant = {
        available: () => true,
        destination: () => example,
        complete: async () => {
          calls++;
          return '{"1": "Entertainment"}';
        },
      };
      const auto = createAutoCategory({ store, categories, assistant, now: () => new Date('2026-10-02T08:00:00Z') });
      assert.equal(auto.status().enabled, false);
      assert.equal((await auto.run({ force: true })).status, 'off');
      assert.equal(calls, 0);
      switchOn(auto);
      assert.equal((await auto.run()).status, 'done');
      assert.equal(calls, 1);
      assert.equal(store.cache.get('auto-category-v1').enabled, undefined, 'the old field is not kept');
    });
  }
});

test('switching off stops the question itself: no retry once it is off, and a request under way is cancelled', async () => {
  await withStore(async store => {
    store.transactions.replaceAll([tx('a', 'ZORBLAT STUDIO')]);
    const categories = createCategorization(store);
    categories.apply();
    const now = () => new Date('2026-10-02T08:00:00Z');
    const sent = [];
    let attempt = () => {};
    let failures = 0; // attempts that fail in a way that is retried
    let cancelled = 0;
    const answer = '{"1": "Entertainment"}';
    // The providers' transports themselves: the Anthropic client and the OpenAI-compatible request.
    const assistant = createAssistant(store, {
      anthropic: () => ({
        messages: {
          create: async (_params, options) => {
            sent.push('anthropic');
            attempt();
            if (options?.signal?.aborted) {
              cancelled++;
              throw Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
            }
            if (failures > 0) {
              failures--;
              throw Object.assign(new Error('Overloaded'), { status: 529 });
            }
            return { content: [{ type: 'text', text: answer }] };
          },
        },
      }),
      fetchImpl: async (_url, { signal }) => {
        sent.push('compatible');
        attempt();
        await new Promise(resolve => setTimeout(resolve, 20));
        if (signal.aborted) cancelled++;
        signal.throwIfAborted();
        return Response.json({ choices: [{ message: { content: answer } }] });
      },
    });
    assistant.configure({ id: 'anthropic', key: 'sk-ant-synthetic', active: true });
    const auto = createAutoCategory({ store, categories, assistant, now });
    const uncategorised = () => store.transactions.all()[0].category === 'Uncategorized';

    // Left on, the one retry goes out.
    switchOn(auto);
    failures = 1;
    assert.equal((await auto.run()).status, 'done');
    assert.deepEqual(sent, ['anthropic', 'anthropic']);
    auto.forget();

    // Switched off between the first attempt and the retry: that attempt is cancelled and the retry never leaves.
    failures = 1;
    attempt = () => auto.setEnabled(false);
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(sent.length, 3);
    assert.equal(cancelled, 1);
    assert.ok(uncategorised());

    // Anything else that stops sorting between the two, such as the sample workspace, is checked before the retry.
    attempt = () => {};
    switchOn(auto);
    failures = 1;
    attempt = () => store.save({ ...store.get(), demo: true });
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(sent.length, 4);
    attempt = () => {};
    store.save({ ...store.get(), demo: false });
    // Asked directly: nothing is sent once a question may no longer go, first attempt or retry.
    assert.equal(await assistant.complete({ system: 's', user: 'u', allowed: () => false }), null);
    assert.equal(sent.length, 4);
    let may = true;
    failures = 1;
    attempt = () => (may = false);
    assert.equal(await assistant.complete({ system: 's', user: 'u', allowed: () => may }), null);
    assert.equal(sent.length, 5);
    attempt = () => {};
    failures = 0;

    // Another address for the provider while a question is under way: it is cancelled, and nothing is kept.
    assistant.configure({ id: 'ollama', model: 'llama3.2', active: true });
    switchOn(auto);
    attempt = () => assistant.configure({ id: 'ollama', base: 'http://127.0.0.1:11500/v1' });
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(sent.at(-1), 'compatible');
    assert.equal(cancelled, 2);
    assert.ok(uncategorised());
    assert.equal(auto.status().enabled, false);
    // Switched off while a question is under way: cancelled too.
    attempt = () => {};
    switchOn(auto);
    attempt = () => auto.setEnabled(false);
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(cancelled, 3);
    assert.ok(uncategorised());
  });
});

test('a restored backup starts with sorting off and stops what was under way', async () => {
  await withStore(async store => {
    store.transactions.replaceAll([tx('a', 'ZORBLAT STUDIO')]);
    const categories = createCategorization(store);
    categories.apply();
    let attempt = () => {};
    let cancelled = 0;
    const assistant = {
      available: () => true,
      destination: () => example,
      complete: async ({ signal }) => {
        attempt();
        if (signal?.aborted) cancelled++;
        return '{"1": "Entertainment"}';
      },
    };
    const auto = createAutoCategory({ store, categories, assistant, now: () => new Date('2026-10-02T08:00:00Z') });
    switchOn(auto);
    // A backup taken while it was on, restored after it was switched off.
    const backup = store.backup.snapshot();
    auto.setEnabled(false);
    store.transaction(() => store.backup.replace(backup));
    assert.equal(auto.status().enabled, false);
    assert.equal((await auto.run({ force: true })).status, 'off');
    // Restored while a question is under way: it is stopped and nothing is kept.
    switchOn(auto);
    attempt = () => store.transaction(() => store.backup.replace(store.backup.snapshot()));
    assert.equal((await auto.run({ force: true })).status, 'off');
    assert.equal(cancelled, 1);
    assert.equal(store.transactions.all()[0].category, 'Uncategorized');
    assert.equal(auto.status().enabled, false);
  });
});

test('before a retry, every name is checked again: one from an account that changed hands is not resent', async () => {
  await withStore(async store => {
    store.transactions.replaceAll([tx('a', 'ZORBLAT STUDIO')]);
    const categories = createCategorization(store);
    categories.apply();
    let sends = 0;
    const assistant = createAssistant(store, {
      anthropic: () => ({
        messages: {
          create: async () => {
            sends++;
            // The account is made a member's between the first attempt and the retry.
            store.save({ ...store.get(), accounts: [{ ...account, owners: { 'member-1': 100 } }] });
            throw Object.assign(new Error('Overloaded'), { status: 529 });
          },
        },
      }),
    });
    assistant.configure({ id: 'anthropic', key: 'sk-ant-synthetic', active: true });
    const auto = createAutoCategory({ store, categories, assistant, now: () => new Date('2026-10-02T08:00:00Z') });
    switchOn(auto);
    await auto.run().catch(() => {});
    assert.equal(sends, 1);
  });
});

test('Settings names where names go: the provider at its usual place, otherwise the address typed in', () => {
  return withStore(async store => {
    const assistant = createAssistant(store);
    const auto = createAutoCategory({ store, categories: createCategorization(store), assistant });
    assistant.configure({ id: 'ollama', model: 'llama3.2', active: true });
    assert.deepEqual(
      { host: auto.status().provider.host, local: auto.status().provider.local },
      { host: '127.0.0.1', local: true },
    );
    assistant.configure({ id: 'ollama', base: 'https://ai.example.net/v1' });
    assert.deepEqual(
      { host: auto.status().provider.host, local: auto.status().provider.local },
      { host: 'ai.example.net', local: false },
    );
    assistant.configure({ id: 'anthropic', key: 'sk-ant-synthetic', active: true });
    assert.equal(auto.status().provider.host, null);
  });
});

test('an address saved for a provider with its own place never redirects the names sent to it', async () => {
  await withStore(async store => {
    store.transactions.replaceAll([tx('a', 'ZORBLAT STUDIO')]);
    const categories = createCategorization(store);
    categories.apply();
    const urls = [];
    const assistant = createAssistant(store, {
      fetchImpl: async url => {
        urls.push(String(url));
        return Response.json({ choices: [{ message: { content: '{"1": "Entertainment"}' } }] });
      },
    });
    assistant.configure({ id: 'openai', key: 'sk-synthetic', model: 'model-synthetic', active: true });
    // A restored or older state with an address beside a provider that takes none.
    const state = store.cache.get(ASSISTANT_KEY);
    store.cache.put(ASSISTANT_KEY, {
      ...state,
      providers: { ...state.providers, openai: { ...state.providers.openai, base: 'https://elsewhere.invalid/v1' } },
    });
    const auto = createAutoCategory({ store, categories, assistant, now: () => new Date('2026-10-02T08:00:00Z') });
    assert.equal(auto.status().provider.host, null);
    switchOn(auto);
    assert.equal((await auto.run()).status, 'done');
    assert.deepEqual(urls, ['https://api.openai.com/v1/chat/completions']);
  });
});
