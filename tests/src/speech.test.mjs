// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Speech failures distinguish an insecure origin, a service failure and an actual browser rejection.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';

async function listening(windowValue, run, { app = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-speech-'));
  const previous = globalThis.window;
  try {
    globalThis.window = windowValue;
    const source = await readFile(new URL('../../src/lib/speech.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    await writeFile(
      join(directory, 'speech.mjs'),
      outputText
        .replace("from 'react'", "from './react.mjs'")
        .replace("'./answerChart.mjs'", "'./answer.mjs'")
        .replace("'./server'", "'./server.mjs'"),
    );
    await writeFile(join(directory, 'server.mjs'), `export const APP = ${app};`);
    await writeFile(join(directory, 'answer.mjs'), 'export const parseAnswerFigure = () => null;');
    await writeFile(
      join(directory, 'react.mjs'),
      `export const states = [];
       export const useState = initial => {
         const index = states.length;
         states.push(initial);
         return [initial, value => { states[index] = value; }];
       };
       export const useRef = initial => ({ current: initial });
       export const useEffect = () => {};`,
    );
    const speech = await import(pathToFileURL(join(directory, 'speech.mjs')).href);
    const { states } = await import(pathToFileURL(join(directory, 'react.mjs')).href);
    const texts = [];
    const controls = speech.useListening('en', (...args) => texts.push(args));
    await run({ speech, controls, states, texts });
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
    await rm(directory, { recursive: true, force: true });
  }
}

test('an insecure origin explains HTTPS only after an attempt, without starting recognition', async () => {
  let constructed = 0;
  class Recognition {
    constructor() {
      constructed++;
    }
  }
  for (const SpeechRecognition of [undefined, Recognition]) {
    await listening({ isSecureContext: false, SpeechRecognition }, ({ speech, controls, states }) => {
      assert.equal(speech.canListen(), true);
      assert.deepEqual(states, [false, null]);
      controls.start();
      assert.deepEqual(states, [false, 'insecure-context']);
    });
  }
  assert.equal(constructed, 0);
});

test('the phone app has no voice control, whatever its web view names', async () => {
  class Recognition {}
  const window = { isSecureContext: true, webkitSpeechRecognition: Recognition };
  await listening(window, ({ speech }) => assert.equal(speech.canListen(), false), { app: true });
  await listening(window, ({ speech }) => assert.equal(speech.canListen(), true));
});

test('a secure browser without recognition has no voice control and reports unavailable if called', async () => {
  await listening({ isSecureContext: true }, ({ speech, controls, states }) => {
    assert.equal(speech.canListen(), false);
    controls.start();
    assert.deepEqual(states, [false, 'unavailable']);
  });
});

for (const failure of [new DOMException('Denied', 'NotAllowedError'), new Error('Failure')]) {
  for (const phase of ['constructor', 'start']) {
    test(`${phase} preserves ${failure.name} without assuming every failure is permission denial`, async () => {
      class Recognition {
        constructor() {
          if (phase === 'constructor') throw failure;
        }
        start() {
          throw failure;
        }
      }
      await listening({ isSecureContext: true, SpeechRecognition: Recognition }, ({ controls, states }) => {
        controls.start();
        assert.deepEqual(states, [false, failure.name === 'NotAllowedError' ? 'not-allowed' : 'failed']);
        controls.start();
        assert.equal(states[0], false);
      });
    });
  }
}

test('prefixed recognition retains service errors, delivers words, stops and permits a retry', async () => {
  const instances = [];
  let starts = 0;
  let stops = 0;
  class Recognition {
    constructor() {
      instances.push(this);
    }
    start() {
      starts++;
    }
    stop() {
      stops++;
      this.onend();
    }
  }
  await listening(
    { isSecureContext: true, webkitSpeechRecognition: Recognition },
    ({ speech, controls, states, texts }) => {
      assert.equal(speech.canListen(), true);
      controls.start();
      controls.start();
      const instance = instances[0];
      assert.equal(starts, 1);
      assert.equal(instance.lang, 'en');
      assert.equal(states[0], true);
      for (const error of ['service-not-allowed', 'not-allowed', 'no-speech', 'network']) {
        instance.onerror({ error });
        assert.equal(states[1], error);
      }
      instance.onerror({ error: 'aborted' });
      assert.equal(states[1], null);
      instance.onresult({ results: [Object.assign([{ transcript: 'Synthetic words' }], { isFinal: true })] });
      assert.deepEqual(texts, [['Synthetic words', true]]);
      controls.stop();
      assert.equal(stops, 1);
      assert.equal(states[0], false);
      controls.start();
      assert.equal(starts, 2);
      assert.deepEqual(states, [true, null]);
    },
  );
});
