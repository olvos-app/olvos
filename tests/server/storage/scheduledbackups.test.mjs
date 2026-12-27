// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Backups made on a schedule: when due, how many are kept, tested by restoring, and erased with the rest.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { keptAs, keptKeys } from '../../../server/lib/kept.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { createScheduledBackups } from '../../../server/storage/scheduledbackups.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const password = 'synthetic-backup-password';
const DAY = 86_400_000;
const account = {
  id: 'a',
  name: 'Savings',
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '42.10',
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
};

async function setup(run, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  const store = createStore(join(dir, 'data'));
  store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
  let time = Date.parse('2026-10-31T10:00:00Z');
  const logged = [];
  const backups = createBackups(store);
  const options = { password, every: 'daily', keep: 2, dir: join(dir, 'backups'), ...overrides.options };
  const scheduled = createScheduledBackups({
    store,
    backups: overrides.backups ?? backups,
    options,
    scratch: join(dir, 'data'),
    now: () => time,
    log: event => logged.push(event),
  });
  // The backups themselves; the note of the last test restore sits beside them.
  const files = () =>
    readdir(options.dir)
      .then(names => names.filter(name => name !== 'olvos-backup-check.json'))
      .catch(() => []);
  try {
    await run({ dir, store, backups, scheduled, options, logged, files, advance: ms => (time += ms) });
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test('off without a password, and no files are made', async () => {
  await setup(async ({ store, backups, files }) => {
    const off = createScheduledBackups({ store, backups, options: null });
    assert.equal(await off.run({ force: true }), null);
    assert.deepEqual(off.status(), { enabled: false });
    assert.equal(off.latest(), null);
    assert.deepEqual(await files(), []);
  });
});

test('saves when due, keeps the newest, and writes private files', async () => {
  await setup(async ({ scheduled, options, files, advance, logged }) => {
    assert.ok(await scheduled.run());
    assert.equal(await scheduled.run(), null, 'not due again yet');
    advance(DAY);
    const second = await scheduled.run();
    advance(DAY);
    const third = await scheduled.run();
    assert.deepEqual((await files()).sort(), [second, third]);
    assert.equal((await stat(join(options.dir, third))).mode & 0o777, 0o600);
    assert.deepEqual(logged, ['backup_saved', 'backup_saved', 'backup_saved']);
    const status = scheduled.status();
    assert.equal(status.count, 2);
    assert.equal(status.lastAt, '2026-11-02T10:00:00Z');
    assert.equal(status.nextAt, '2026-11-03T10:00:00.000Z');
    // Each was restored into a scratch copy first, and what came back is noted; the copy itself is gone.
    assert.deepEqual(status.checked, {
      at: '2026-11-02T10:00:00.000Z',
      name: third,
      accounts: 1,
      transactions: 0,
    });
    assert.equal((await stat(join(options.dir, 'olvos-backup-check.json'))).mode & 0o777, 0o600);
    assert.deepEqual(
      (await readdir(options.dir)).filter(name => name.startsWith('.restore-check-')),
      [],
    );
  });
});

test('a test copy left by a stop halfway through is removed, even when no backup is due', async () => {
  await setup(async ({ dir, scheduled, options }) => {
    await scheduled.run();
    const left = [join(dir, 'data', '.restore-check-left'), join(options.dir, '.restore-check-older')];
    for (const folder of left) {
      await mkdir(folder);
      await writeFile(join(folder, 'olvos.sqlite'), 'synthetic');
    }
    assert.equal(await scheduled.run(), null, 'not due');
    for (const folder of left) await assert.rejects(stat(folder), { code: 'ENOENT' });
    // The live data beside it is untouched.
    assert.ok((await stat(join(dir, 'data', 'olvos.sqlite'))).isFile());
  });
});

test('a test copy left by a crash is removed at start-up, before any background run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  const store = createStore(join(dir, 'data'));
  const left = join(dir, 'data', '.restore-check-crashed');
  await mkdir(left);
  await writeFile(join(left, 'olvos.sqlite'), 'synthetic');
  try {
    createScheduledBackups({
      store,
      backups: createBackups(store),
      options: { password, every: 'daily', keep: 2, dir: join(dir, 'backups') },
      scratch: join(dir, 'data'),
      log: () => {},
    });
    await assert.rejects(stat(left), { code: 'ENOENT' });
    assert.ok((await stat(join(dir, 'data', 'olvos.sqlite'))).isFile());
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a backup whose test restore comes back incomplete is never kept', async () => {
  const real = {};
  const backups = {
    export: input => real.backups.export(input),
    rehearse: () => Promise.reject(Error('A test restore of the backup came back incomplete (transactions).')),
  };
  await setup(
    async ({ store, scheduled, files }) => {
      real.backups = createBackups(store);
      assert.equal(await scheduled.run(), null);
      assert.deepEqual(await files(), []);
      assert.match(scheduled.status().error.message, /came back incomplete/);
      assert.equal(scheduled.status().checked, null);
    },
    { backups },
  );
});

test('a test restore brings everything back into a scratch copy and leaves nothing behind', async () => {
  await setup(async ({ dir, store, backups }) => {
    store.save({
      version: 1,
      demo: false,
      accounts: [account],
      transactions: [
        {
          id: 't1',
          accountId: 'a',
          date: '2026-10-02',
          description: 'Corner Grocer',
          amount: '12.00',
          kind: 'Expense',
          category: 'Groceries',
        },
      ],
    });
    const backup = await backups.export({ password, includeCredentials: true });
    const scratch = join(dir, 'checks');
    await mkdir(scratch);
    const back = await backups.rehearse({ backup, password, directory: scratch });
    assert.equal(back.accounts, 1);
    assert.equal(back.transactions, 1);
    assert.deepEqual(await readdir(scratch), []);
    // The live workspace is untouched.
    assert.equal(store.transactions.all().length, 1);
    await assert.rejects(
      backups.rehearse({ backup, password: 'synthetic-wrong-password', directory: scratch }),
      /Could not unlock/,
    );
    assert.deepEqual(await readdir(scratch), []);
  });
});

test('a scheduled backup restores into a new install', async () => {
  await setup(async ({ dir, store, scheduled, options, files }) => {
    await scheduled.run();
    const [file] = await files();
    const backup = JSON.parse(await readFile(join(options.dir, file), 'utf8'));
    const fresh = createStore(join(dir, 'fresh'));
    try {
      const restoring = createBackups(fresh);
      const review = await restoring.inspect({ backup, password });
      assert.equal(review.summary.accounts, 1);
      await restoring.restore({
        backup,
        password,
        fingerprint: review.fingerprint,
        expectedRevision: review.expectedRevision,
      });
      assert.deepEqual(fresh.accounts().accounts, [account]);
    } finally {
      fresh.close();
    }
    await assert.rejects(
      createBackups(store).inspect({ backup, password: 'synthetic-wrong-password' }),
      /Could not unlock/,
    );
  });
});

test('empty and sample workspaces are skipped, so they never push out real backups', async () => {
  await setup(async ({ store, scheduled, files, advance }) => {
    await scheduled.run();
    store.save({ version: 1, demo: false, accounts: [], transactions: [] });
    for (let day = 0; day < 5; day++) {
      advance(DAY);
      assert.equal(await scheduled.run(), null);
    }
    store.save({ version: 1, demo: true, accounts: [account], transactions: [] });
    assert.equal(await scheduled.run({ force: true }), null);
    assert.equal((await files()).length, 1);
    assert.equal(scheduled.status().waiting, true);
  });
});

test('a failed backup keeps the old ones, reports it, and clears once one works', async () => {
  let broken = false;
  const real = {};
  const backups = {
    export: input => (broken ? Promise.reject(Error('synthetic failure')) : real.backups.export(input)),
    rehearse: input => real.backups.rehearse(input),
  };
  await setup(
    async ({ store, scheduled, files, logged, advance }) => {
      real.backups = createBackups(store);
      await scheduled.run();
      const before = await files();
      broken = true;
      advance(DAY);
      assert.equal(await scheduled.run(), null);
      assert.deepEqual(await files(), before);
      assert.equal(scheduled.status().error.message, 'synthetic failure');
      assert.ok(logged.includes('backup_failed'));
      broken = false;
      await scheduled.run();
      assert.equal(scheduled.status().error, null);
    },
    { backups },
  );
});

test('a backup made while the workspace was restored or erased is thrown away', async () => {
  const real = {};
  const holder = {};
  const backups = {
    async export(input) {
      const made = await real.backups.export(input);
      holder.store.erase();
      return made;
    },
    rehearse: input => real.backups.rehearse(input),
  };
  await setup(
    async ({ store, scheduled, files }) => {
      real.backups = createBackups(store);
      holder.store = store;
      assert.equal(await scheduled.run(), null);
      assert.deepEqual(await files(), []);
    },
    { backups },
  );
});

test('erasing everything removes scheduled backups and leaves other files in the folder', async () => {
  await setup(async ({ dir, store, options, files }) => {
    const handle = createHandler(store, null, undefined, undefined, {
      ...loadConfig({ DATA_DIR: join(dir, 'data') }),
      backup: options,
    });
    const post = localClient(handle);
    assert.equal((await post('backups/latest', {})).status, 404);
    const saved = await post('backups/now', {});
    assert.equal(saved.json.count, 1);
    const latest = await post('backups/latest', {});
    assert.match(latest.json.name, /^olvos-backup-/);
    await writeFile(join(options.dir, 'notes.txt'), 'kept');
    assert.equal((await post('erase', { confirm: 'ERASE' })).status, 200);
    assert.deepEqual(await files(), ['notes.txt']);
  });
});

test('backup settings are checked at start', () => {
  assert.equal(loadConfig({}).backup, null);
  const on = loadConfig({ DATA_DIR: '/synthetic', OLVOS_BACKUP_PASSWORD: password });
  assert.deepEqual(
    { ...on.backup, password: undefined },
    { password: undefined, every: 'daily', keep: 30, dir: '/synthetic/backups' },
  );
  assert.throws(() => loadConfig({ OLVOS_BACKUP_PASSWORD: 'short' }), /12 characters/);
  for (const every of ['hourly', 'constructor', '__proto__', 'toString']) {
    assert.throws(() => loadConfig({ OLVOS_BACKUP_PASSWORD: password, OLVOS_BACKUP_EVERY: every }), /daily or weekly/);
  }
  assert.throws(() => loadConfig({ OLVOS_BACKUP_PASSWORD: password, OLVOS_BACKUP_KEEP: '0' }), /1 to 365/);
});

test('two payments that came to match after a change both come back from a backup', async () => {
  await setup(async ({ dir, store, backups }) => {
    const row = (id, category) => ({
      id,
      accountId: 'a',
      date: '2026-10-02',
      description: 'Corner Grocer',
      amount: '12.00',
      kind: 'Expense',
      category,
    });
    store.save({
      version: 1,
      demo: false,
      accounts: [account],
      transactions: [row('t1', 'Groceries'), row('t2', 'Dining')],
    });
    store.transactions.update([row('t2', 'Groceries')]);
    assert.equal(store.transactions.all().length, 2);
    const backup = await backups.export({ password, includeCredentials: true });
    const scratch = join(dir, 'checks');
    await mkdir(scratch);
    assert.equal((await backups.rehearse({ backup, password, directory: scratch })).transactions, 2);
    const fresh = createStore(join(dir, 'fresh'));
    try {
      const restoring = createBackups(fresh);
      const review = await restoring.inspect({ backup, password });
      await restoring.restore({
        backup,
        password,
        fingerprint: review.fingerprint,
        expectedRevision: review.expectedRevision,
      });
      assert.deepEqual(
        fresh.transactions
          .all()
          .map(t => t.id)
          .sort(),
        ['t1', 't2'],
      );
    } finally {
      fresh.close();
    }
  });
});

test('a backup that stopped the server isn’t tried again at every start, and Settings says why', async () => {
  await setup(async ({ options, scheduled, files, advance }) => {
    // The server ends in the middle of one: its note of having started stays.
    await mkdir(options.dir, { recursive: true });
    await writeFile(join(options.dir, 'olvos-backup-attempt.json'), JSON.stringify({ at: '2026-10-31T09:59:30.000Z' }));
    assert.equal(await scheduled.run(), null);
    assert.match(scheduled.status().error.message, /ran out of memory/);
    assert.equal(await scheduled.run(), null, 'nor on the next pass');
    advance(DAY / 2);
    assert.ok(await scheduled.run(), 'later it is');
    assert.equal(scheduled.status().error, null);
    assert.equal((await files()).length, 1, 'and the note is gone');
  });
});

test('what the latest backup could not read is said by kind, also after a restart, until a later one reads all', async () => {
  await setup(async ({ dir, store, backups, scheduled, options, advance }) => {
    store.cache.put('watchlist-v1@member-7', ['SECRET']);
    const name = await scheduled.run();
    const unread = [{ kind: 'watchlist', member: true }];
    assert.deepEqual(scheduled.status().checked.unread, unread);
    const saved = JSON.parse(await readFile(join(options.dir, name), 'utf8'));
    assert.equal(saved.unread, undefined, 'the file itself says nothing outside its encryption');
    assert.doesNotMatch(await readFile(join(options.dir, 'olvos-backup-check.json'), 'utf8'), /member-7|SECRET/);
    const restarted = createScheduledBackups({ store, backups, options, scratch: join(dir, 'data') });
    assert.deepEqual(restarted.status().checked.unread, unread);
    store.cache.remove('watchlist-v1@member-7');
    advance(DAY);
    assert.ok(await scheduled.run());
    assert.equal(scheduled.status().checked.unread, undefined);
  });
});

test('every kind of value a backup can fail to read has its words, in both languages', async () => {
  await setup(async ({ store, backups }) => {
    for (const key of [...keptKeys().filter(key => !keptAs(key).apart), 'fx-latest', 'something-newer']) {
      store.cache.put(key, 'unreadable');
    }
    const { unread } = await backups.export({ password });
    const named = new Set(unread.map(u => u.kind));
    for (const language of ['en', 'de']) {
      const file = new URL(`../../../src/i18n/${language}/backup.json`, import.meta.url);
      assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8')).kinds).sort(), [...named].sort(), language);
    }
  });
});

test('erasing with scheduled backups turned off still removes the ones saved earlier', () =>
  withStore(async (store, dir) => {
    const file = join(dir, 'olvos-backup-2026-10-01T10-00-00Z.json');
    await writeFile(file, '{}');
    const off = createScheduledBackups({ store, backups: createBackups(store), options: null, dir });
    off.removeAll();
    await assert.rejects(writeFile(file, '', { flag: 'r+' }), /ENOENT/);
  }));

test('a backup folder that cannot be read shows in the status instead of failing Settings', () =>
  withStore(async (store, dir) => {
    const file = join(dir, 'a-file');
    await writeFile(file, 'not a folder');
    const options = { password: 'synthetic-backup-password', every: 'daily', keep: 2, dir: file };
    const status = createScheduledBackups({ store, backups: createBackups(store), options }).status();
    assert.equal(status.enabled, true);
    assert.equal(status.count, 0);
    assert.match(status.error.message, /ENOTDIR/);
  }));
