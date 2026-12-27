// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone app's server address: what a person types becomes one tidy form, or is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { tidyAddress } from '../../../shared/app/address.mjs';

test('an address is kept as the server alone, with https assumed', () => {
  assert.equal(tidyAddress('olvos.example.com'), 'https://olvos.example.com');
  assert.equal(tidyAddress('  https://olvos.example.com/  '), 'https://olvos.example.com');
  assert.equal(tidyAddress('https://olvos.example.com/#/cash-flow?x=1'), 'https://olvos.example.com');
  assert.equal(tidyAddress('OLVOS.Example.com:8443/app'), 'https://olvos.example.com:8443');
  assert.equal(tidyAddress('http://192.168.1.20:5173'), 'http://192.168.1.20:5173');
  assert.equal(tidyAddress('192.168.1.20:5173'), 'https://192.168.1.20:5173');
  assert.equal(tidyAddress('nas'), 'https://nas');
  assert.equal(tidyAddress('https://someone:secret@olvos.example.com'), 'https://olvos.example.com');
});

test('what can’t be a server’s address is refused', () => {
  for (const typed of [
    '',
    '   ',
    'my server',
    'ftp://olvos.example.com',
    'javascript:alert(1)',
    'file:///etc/hosts',
    'https://',
    null,
    undefined,
  ]) {
    assert.equal(tidyAddress(typed), null, String(typed));
  }
});
