// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Maintenance commands run on the machine that hosts Olvos (they need access to DATA_DIR):
//   node server/cli.mjs reset-2fa     remove the admin's authenticator (lost phone) and sign everyone out
//   node server/cli.mjs sign-out-all  sign everyone out, on every device
//   node server/cli.mjs forget-unreadable  remove saved data this version can't read, so it can be started again
// In Docker: docker exec olvos node server/cli.mjs reset-2fa
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { endEverySession, resetTwoFactor } from './access/auth.mjs';
import { createStore } from './storage/store.mjs';

const COMMANDS = {
  'reset-2fa'(store) {
    resetTwoFactor(store);
    return "The admin's two-factor sign-in was reset and everyone was signed out. The admin's next sign-in sets it up again.";
  },
  'sign-out-all'(store) {
    endEverySession(store);
    store.activity.record('sign-out-everywhere', { from: 'command line' });
    return 'Everyone was signed out, on every device.';
  },
  'forget-unreadable'(store) {
    const { kinds, copy } = store.forgetUnreadable();
    if (!kinds.length) return 'Everything saved can be read. Nothing was removed.';
    store.activity.record('unreadable_forgotten', { kinds: kinds.join(', ') });
    return `Removed what this version can't read: ${kinds.join(', ')}. The rest is as it was. All of it from before is in ${copy}, in the data folder.`;
  },
};

const command = Object.hasOwn(COMMANDS, process.argv[2] ?? '') ? COMMANDS[process.argv[2]] : null;
const directory = resolve(process.env.DATA_DIR || 'data');
if (!command) {
  console.error(`Usage: node server/cli.mjs <${Object.keys(COMMANDS).join(' | ')}>`);
  process.exitCode = 1;
} else if (!existsSync(resolve(directory, 'olvos.sqlite'))) {
  // Opening it would make an empty workspace there and report success.
  console.error(`No Olvos data in ${directory}. Set DATA_DIR to the folder the server uses.`);
  process.exitCode = 1;
} else {
  const store = createStore(directory);
  try {
    console.log(command(store));
  } finally {
    store.close();
  }
}
