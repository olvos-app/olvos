// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Automatic encrypted backups, off until OLVOS_BACKUP_PASSWORD is set. Each file is the same format as a
// downloaded backup. It's decrypted and restored into a scratch copy before it counts, and old files go only after a
// new one is saved.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { DAY } from '../../shared/core/period.mjs';

export const BACKUP_INTERVALS = { daily: DAY, weekly: 7 * DAY };
const NAME = /^olvos-backup-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.json$/;
const TEMPORARY = /^olvos-backup-.*\.tmp$/;
// What the last test restore brought back, kept beside the backups so it outlives a restart.
const CHECK = 'olvos-backup-check.json';
// There while a backup is being made. Found at the next start, it means the last one never finished: the server was
// stopped, most likely for using more memory than it has.
const ATTEMPT = 'olvos-backup-attempt.json';
const RETRY_MS = 12 * 3_600_000;
const SCRATCH = /^\.restore-check-/;

export function createScheduledBackups({
  store,
  backups,
  options,
  dir = options?.dir,
  scratch = dir,
  now = () => Date.now(),
  log = () => {},
}) {
  let running = false,
    failure = null;
  const entries = () => {
    try {
      return readdirSync(dir);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };
  /** Saved backups, newest first, by the time in the name (it sorts as text). */
  const saved = () =>
    entries()
      .filter(name => NAME.test(name))
      .sort((a, b) => savedAt(b).localeCompare(savedAt(a)));
  const savedAt = name => {
    const [, date, hours, minutes, seconds] = NAME.exec(name);
    return `${date}T${hours}:${minutes}:${seconds}Z`;
  };
  const lastAt = () => {
    const [latest] = saved();
    return latest ? savedAt(latest) : null;
  };
  const tryWrite = (path, text) => {
    try {
      writeFileSync(path, text, { mode: 0o600 });
    } catch (error) {
      log('backup_check_unsaved', error);
    }
  };
  // A test copy left by a stop halfway through holds a whole workspace: removed at the next chance, even when no
  // backup is due.
  function sweep() {
    for (const folder of new Set([scratch, dir].filter(Boolean))) {
      let names;
      try {
        names = readdirSync(folder);
      } catch {
        continue;
      }
      for (const left of names.filter(name => SCRATCH.test(name))) {
        try {
          rmSync(resolve(folder, left), { recursive: true, force: true });
        } catch (error) {
          // Never in the way of a backup or the other background work: said in the logs, tried again next time.
          log('backup_check_left', error);
        }
      }
    }
  }
  // At start-up too, before anything else: a crash leaves no plaintext copy until the first background run.
  sweep();
  /** The last test restore, while the backup it tested is still kept. */
  const lastCheck = () => {
    try {
      const check = JSON.parse(readFileSync(resolve(dir, CHECK), 'utf8'));
      return saved().includes(check.name) ? check : null;
    } catch {
      return null;
    }
  };
  // An empty or sample workspace must never push real backups out of the kept set.
  const worthSaving = () => {
    const { demo, accounts } = store.accounts();
    return !demo && accounts.length > 0;
  };
  /** When a backup started that never finished, or null. */
  const cutShort = () => {
    if (!dir) return null;
    try {
      const at = JSON.parse(readFileSync(resolve(dir, ATTEMPT), 'utf8')).at;
      return Number.isFinite(Date.parse(at)) ? at : null;
    } catch {
      return null;
    }
  };
  const cutShortMessage =
    'The last backup stopped the server before it finished, most likely because it ran out of memory. Give Olvos more memory (“Operations” in the documentation says how); it tries again later.';
  function due() {
    // Trying again at every start would stop the server each time, and it would never stay up.
    const attempt = cutShort();
    if (attempt && now() - Date.parse(attempt) < RETRY_MS) {
      if (!failure) {
        failure = { at: attempt, message: cutShortMessage };
        log('backup_failed', Error(cutShortMessage));
      }
      return false;
    }
    const last = Date.parse(lastAt() ?? 0);
    return now() - last >= BACKUP_INTERVALS[options.every];
  }
  /** Saves one backup when due, or now when forced. Never throws: failures are reported and shown in Settings. */
  async function run({ force = false } = {}) {
    if (!options) sweep();
    if (!options || running) return null;
    running = true;
    const generation = store.generation();
    const name = `olvos-backup-${new Date(now()).toISOString().slice(0, 19).replaceAll(':', '-')}Z.json`;
    const temporary = resolve(options.dir ?? '.', `${name}.tmp`);
    let started = false;
    try {
      sweep();
      if (!worthSaving() || (!force && !due())) return null;
      mkdirSync(options.dir, { recursive: true, mode: 0o700 });
      started = true;
      tryWrite(resolve(options.dir, ATTEMPT), JSON.stringify({ at: new Date(now()).toISOString() }));
      const { unread: _named, ...backup } = await backups.export({
        password: options.password,
        includeCredentials: true,
      });
      mkdirSync(scratch, { recursive: true, mode: 0o700 });
      const back = await backups.rehearse({ backup, password: options.password, directory: scratch });
      // Restored or erased while this was being made: it's no longer what the person has.
      if (generation !== store.generation()) return null;
      // On the disk itself before older ones are removed: a power cut never leaves an empty newest file.
      writeFileSync(temporary, JSON.stringify(backup), { mode: 0o600, flush: true });
      renameSync(temporary, resolve(options.dir, name));
      for (const old of saved().slice(options.keep)) rmSync(resolve(options.dir, old));
      failure = null;
      log('backup_saved');
      // Only a note: a backup that's saved stays saved if this can't be written.
      tryWrite(
        resolve(options.dir, CHECK),
        JSON.stringify({
          at: new Date(now()).toISOString(),
          name,
          accounts: back.accounts,
          transactions: back.transactions,
          // What this version couldn't read, for Settings to say.
          ...(back.unread?.length ? { unread: back.unread } : {}),
        }),
      );
      return name;
    } catch (error) {
      rmSync(temporary, { force: true });
      failure = { at: new Date(now()).toISOString(), message: error.message };
      log('backup_failed', error);
      return null;
    } finally {
      running = false;
      if (started) rmSync(resolve(options.dir, ATTEMPT), { force: true });
    }
  }
  return {
    run,
    status() {
      if (!options) return { enabled: false };
      const base = { enabled: true, every: options.every, keep: options.keep, waiting: !worthSaving() };
      let last;
      try {
        last = lastAt();
      } catch (error) {
        // A folder that can't be read is a problem to show in Settings, not a reason for Settings to fail.
        return {
          ...base,
          count: 0,
          lastAt: null,
          nextAt: null,
          error: failure ?? { at: new Date(now()).toISOString(), message: error.message },
        };
      }
      return {
        ...base,
        checked: lastCheck(),
        count: saved().length,
        lastAt: last,
        nextAt: last ? new Date(Date.parse(last) + BACKUP_INTERVALS[options.every]).toISOString() : null,
        error: failure,
      };
    },
    /** The newest saved backup, for downloading from Settings. */
    latest() {
      const [latest] = options ? saved() : [];
      return latest ? { name: latest, backup: JSON.parse(readFileSync(resolve(options.dir, latest), 'utf8')) } : null;
    },
    /** Part of erasing everything. Only files this feature wrote, since the folder may be shared. */
    removeAll() {
      if (!dir) return;
      for (const name of entries()) {
        if (NAME.test(name) || TEMPORARY.test(name) || name === CHECK || name === ATTEMPT || SCRATCH.test(name)) {
          rmSync(resolve(dir, name), { recursive: true, force: true });
        }
      }
      sweep();
      failure = null;
    },
  };
}
