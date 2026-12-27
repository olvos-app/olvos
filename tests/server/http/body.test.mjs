// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading a request's body: whole, in bytes, and refused past its limit.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { readBody } from '../../../server/http/body.mjs';

test('a body is read whole, however it arrives', async () => {
  assert.equal(await readBody(Readable.from([]), 10), '');
  assert.equal(await readBody(Readable.from(['{"a":', '1}']), 100), '{"a":1}');
  // A character split across two pieces is one character, not two broken ones.
  const euro = Buffer.from('€');
  assert.equal(await readBody(Readable.from([euro.subarray(0, 1), euro.subarray(1)]), 100), '€');
});

test('the limit is in bytes, and what is over it is refused before the rest is read', async () => {
  assert.equal(await readBody(Readable.from(['abcd']), 4), 'abcd');
  await assert.rejects(readBody(Readable.from(['abcde']), 4), { status: 413, message: /exceeds the supported size/ });
  // Two characters, six bytes.
  await assert.rejects(readBody(Readable.from(['€€']), 5), /exceeds the supported size limit/);
  let read = 0;
  const pieces = (function* () {
    for (const piece of ['aaa', 'bbb', 'ccc']) {
      read += 1;
      yield piece;
    }
  })();
  await assert.rejects(readBody(Readable.from(pieces), 4), /exceeds/);
  assert.equal(read, 2, 'stopped at the piece that went over');
});
