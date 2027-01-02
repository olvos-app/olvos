// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Complete backups: everything in the workspace, history and (optionally) credentials, encrypted with
// the user's password (scrypt + AES-256-GCM). Restores are validated and reviewed before replacing data.

import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

import { currencies, dateValid, minor, validateWorkspace } from '../../shared/core/domain.mjs';
import { HOLDING_NOTES_KEY, validateHoldingNotes } from '../../shared/investments/holdingnotes.mjs';
import { CHART_DRAWINGS_KEY, chartDrawingsProblem } from '../../shared/markets/chartdrawings.mjs';
import { TIMELINE_NOTES_KEY, validateTimelineNotes } from '../accounts/timelinenotes.mjs';
import { MONTH_REVIEWS_KEY, validateMonthReviews } from '../cashflow/monthreview.mjs';
import { PLANNED_TRANSFERS_KEY, validatePlannedTransfers } from '../cashflow/plannedtransfers.mjs';
import { HOLDING_TARGETS_KEY, validateAllocation } from '../investments/allocation.mjs';
import {
  CLASSIFICATION_TARGET_PREFIX,
  CLASSIFICATIONS_KEY,
  validateClassifications,
} from '../investments/classifications.mjs';
import { INSTRUMENT_KEY, validateInstrumentStore } from '../investments/instruments.mjs';
import { RULES_KEY, validateRuleSettings } from '../investments/rules.mjs';
import { STRATEGIES_KEY, validateStrategies } from '../investments/strategies.mjs';
import { fail } from '../lib/errors.mjs';
import { isReadable, keptAs } from '../lib/kept.mjs';
import { PRICE_FEEDS_KEY, validateFeedStore } from '../markets/pricefeeds.mjs';
import { validateWatchlist, WATCHLIST_KEY } from '../markets/watchlist.mjs';
import { ALERTS_KEY, validateAlertSettings } from '../operations/alerts.mjs';
import { INBOX_KEY, validateInboxState } from '../operations/inbox.mjs';
import { NOTIFICATIONS_KEY, validateNotificationState } from '../operations/notifications.mjs';
import { DECISIONS_KEY, validateDecisions } from '../planning/decisions.mjs';
import { LIFE_EVENTS_KEY, validateLifeEvents } from '../planning/lifeevents.mjs';
import { PLANNING_KEY, validateProfile } from '../planning/planningprofile.mjs';
import { SCENARIOS_KEY, validateScenarios } from '../planning/planningscenarios.mjs';
import { PROJECTION_KEY, validateProjection } from '../planning/projection.mjs';
import { CHANGES_KEY, SEEN_KEY, validateChanges, validateSeen } from './changes.mjs';
import { hash, recordIdentity, validateRecord } from './history.mjs';
import { createStore } from './store.mjs';
import { isCredentials } from './vault.mjs';
const pack = promisify(gzip);
const unpack = promisify(gunzip);
/** The most a backup may hold once unpacked: about 150,000 transactions with their evidence. */
const MAX_BYTES = 160_000_000;
/** The most saved records, and holdings worked out from them, a backup lists. */
const MAX_RECORDS = 1_000_000;
/** The most a packed backup may hold, as base64: refused when made, as it would be when read. */
const MAX_ENVELOPE = 54_000_000;
const derive = promisify(scrypt),
  format = 'olvos-encrypted-backup',
  aad = Buffer.from(`${format}:1`);
const DATA_FORMAT = 'olvos-complete-backup';
const RATES_KEY = 'fx-latest';
const bad = () => Error('Invalid or unsupported backup data. Nothing was restored.');
const text = v => typeof v === 'string' && v.length > 0 && v.length <= 240;
const list = (v, max = 200000) => {
  if (!Array.isArray(v) || v.length > max) throw bad();
  return v;
};
/**
 * What a backup holds a kept value to, by its key, beyond what its reader needs (server/lib/kept.mjs). Budgets, goals
 * and the rest are held to that alone.
 */
const CHECKS = new Map([
  [INSTRUMENT_KEY, validateInstrumentStore],
  [ALERTS_KEY, validateAlertSettings],
  [INBOX_KEY, validateInboxState],
  [CHANGES_KEY, validateChanges],
  [SEEN_KEY, validateSeen],
  [NOTIFICATIONS_KEY, validateNotificationState],
  [RULES_KEY, validateRuleSettings],
  [WATCHLIST_KEY, validateWatchlist],
  [HOLDING_NOTES_KEY, validateHoldingNotes],
  [
    CHART_DRAWINGS_KEY,
    value => {
      if (chartDrawingsProblem(value)) throw bad();
    },
  ],
  [PRICE_FEEDS_KEY, validateFeedStore],
  [CLASSIFICATIONS_KEY, validateClassifications],
  [PLANNING_KEY, validateProfile],
  [SCENARIOS_KEY, validateScenarios],
  [DECISIONS_KEY, validateDecisions],
  [TIMELINE_NOTES_KEY, validateTimelineNotes],
  [MONTH_REVIEWS_KEY, validateMonthReviews],
  [PLANNED_TRANSFERS_KEY, validatePlannedTransfers],
  [PROJECTION_KEY, validateProjection],
  [LIFE_EVENTS_KEY, validateLifeEvents],
  ['allocation', value => validateAllocation(value)],
  [HOLDING_TARGETS_KEY, value => validateAllocation({ ...value, dimension: 'holding' })],
  [STRATEGIES_KEY, validateStrategies],
  [RATES_KEY, validateRates],
]);
/** The kinds of values left unread, each once: never whose they are beyond "a member's", and nothing of what they say. */
function unreadKinds(unread = []) {
  const kinds = new Map();
  for (const c of unread) {
    const [key, person] = String(c?.id).split('@');
    const kind = key === RATES_KEY ? 'rates' : (keptAs(key)?.kind ?? 'other');
    kinds.set(`${kind}@${Boolean(person)}`, { kind, member: Boolean(person) });
  }
  return [...kinds.values()];
}
/**
 * A classification with the groups these targets name. A member's targets can outlive a group or classification that was
 * removed: left over, they are worth no failed backup, so only their shape is checked.
 */
const groupsNamed = (value, id) => [
  { id, groups: Object.keys({ ...value.targets, ...value.glide?.targets }).map(group => ({ id: group })) },
];
const unique = values => {
  if (new Set(values).size !== values.length) throw bad();
};
function validateRates(v) {
  if (
    v.base !== 'EUR' ||
    !dateValid(v.date) ||
    !dateValid(v.fetchedAt?.slice(0, 10)) ||
    !text(v.provider) ||
    v.rates?.EUR !== '1'
  ) {
    throw bad();
  }
  for (const [code, rate] of Object.entries(v.rates || {})) {
    if (!Object.hasOwn(currencies, code) || typeof rate !== 'string' || minor(rate, 10) <= 0n) throw bad();
  }
}
const classificationsIn = data =>
  list(data.cache, 20000).find(c => c?.id === CLASSIFICATIONS_KEY)?.value?.classifications || [];
/** One kept value: a member's own copy (key@person) is held to the same rules as the household's. */
function checkValue(c, classifications) {
  if (!text(c.id) || !c.value || typeof c.value !== 'object') throw bad();
  const [key, person] = c.id.split('@');
  if (!isReadable(c.id, c.value)) throw bad();
  CHECKS.get(key)?.(c.value);
  if (key.startsWith(CLASSIFICATION_TARGET_PREFIX)) {
    const dimension = key.slice(CLASSIFICATION_TARGET_PREFIX.length);
    validateAllocation({ ...c.value, dimension }, person ? groupsNamed(c.value, dimension) : classifications);
  }
}
const readable = (c, classifications) => {
  try {
    checkValue(c, classifications);
    return true;
  } catch {
    return false;
  }
};
/**
 * The backup with every kept value this version can't read moved from `cache` to `unread`: one list saved in another
 * shape must stop neither a backup nor the restore of everything else. It stays in the file, for a version that can.
 */
function withUnreadApart({ unread = [], ...data }) {
  const all = [...list(data.cache, 20000), ...list(unread, 20000)];
  // Targets set for a classification that can't be read go with it.
  const classifications = classificationsIn({
    cache: all.filter(c => c?.id === CLASSIFICATIONS_KEY && readable(c, [])),
  });
  const apart = [];
  const cache = all.filter(c => {
    const kept = readable(c, classifications);
    if (!kept) apart.push(c);
    return kept;
  });
  return { ...data, cache, ...(apart.length ? { unread: apart } : {}) };
}
/** Refuses a backup this version couldn't restore. The error's `part` names where, never what is in it. */
export function validateBackup(data) {
  let part = 'file';
  try {
    return checkParts(data, name => (part = name));
  } catch (error) {
    error.part = part;
    throw error;
  }
}
function checkParts(data, at) {
  if (data?.format !== DATA_FORMAT || data.version !== 2 || !dateValid(data.createdAt?.slice(0, 10))) throw bad();
  at('accounts');
  validateWorkspace(data.workspace);
  at('connections');
  const connections = list(data.connections, 50),
    connectionIds = new Set();
  for (const { connection: c, credentials } of connections) {
    if (
      !c ||
      !text(c.id) ||
      !text(c.label) ||
      !text(c.providerId) ||
      !Number.isInteger(c.adapterVersion) ||
      connectionIds.has(c.id)
    ) {
      throw bad();
    }
    connectionIds.add(c.id);
    if (credentials !== undefined && !isCredentials(credentials)) {
      at('keys');
      throw bad();
    }
  }
  at('keys');
  for (const { id, purpose, value } of list(data.secrets ?? [], 1000)) {
    if (!text(id) || typeof purpose !== 'string' || !value || JSON.stringify(value).length > 20_000) throw bad();
  }
  at('sources');
  const archives = list(data.archives, 50000),
    archiveIds = new Set();
  for (const a of archives) {
    if (
      !text(a.id) ||
      !text(a.providerId) ||
      !text(a.externalAccountId) ||
      !text(a.label) ||
      !dateValid(a.createdAt?.slice(0, 10)) ||
      a.id !== hash([a.providerId, a.externalAccountId]) ||
      archiveIds.has(a.id)
    ) {
      throw bad();
    }
    archiveIds.add(a.id);
  }
  for (const { connection: c } of connections) {
    for (const id of [c.archiveId, ...Object.values(c.archiveIds || {})].filter(Boolean)) {
      if (!archiveIds.has(id)) throw bad();
    }
  }
  at('history');
  unique(
    list(data.records, MAX_RECORDS).map(row => {
      if (
        !archiveIds.has(row.archiveId) ||
        !Array.isArray(row.origins) ||
        row.origins.length > 1000 ||
        row.origins.some(
          o => !o || !['api', 'statement'].includes(o.type) || (o.batchId !== undefined && !text(o.batchId)),
        )
      ) {
        throw bad();
      }
      validateRecord(row.kind, row.record);
      if (row.identity !== recordIdentity(row.kind, row.record)) throw bad();
      return JSON.stringify([row.archiveId, row.kind, row.identity]);
    }),
  );
  at('imports');
  const imports = list(data.imports, 100_000);
  for (const row of imports) if (!text(row.id) || !archiveIds.has(row.archiveId)) throw bad();
  unique(imports.map(r => r.id));
  at('readings');
  const details = list(data.details, 50);
  for (const d of details) {
    const v = d.value;
    if (
      !connectionIds.has(d.connectionId) ||
      !v ||
      !dateValid(v.fetchedAt?.slice(0, 10)) ||
      !v.coverage ||
      // A statement source with nothing imported yet has no dates to report.
      (!(v.derived && v.coverage.from === null && v.coverage.to === null) &&
        !(dateValid(v.coverage.from) && dateValid(v.coverage.to)))
    ) {
      throw bad();
    }
    list(v.positions, MAX_RECORDS);
    list(v.copies, MAX_RECORDS);
    if (list(v.warnings, 1000).some(w => typeof w !== 'string')) throw bad();
    for (const t of list(v.trades, MAX_RECORDS)) validateRecord('trade', t);
    for (const b of list(v.balances, MAX_RECORDS)) validateRecord('balance', b);
  }
  unique(details.map(d => d.connectionId));
  for (const key of ['runs', 'valuations']) {
    at(key);
    const rows = list(data[key]);
    for (const r of rows) if (!text(r.id) || !connectionIds.has(r.connectionId)) throw bad();
    unique(rows.map(r => r.id));
  }
  at('lists');
  const classifications = classificationsIn(data);
  for (const c of data.cache) checkValue(c, classifications);
  unique(data.cache.map(c => c.id));
  at('preferences');
  if (
    data.preferences !== undefined &&
    (typeof data.preferences !== 'object' || data.preferences === null || Array.isArray(data.preferences))
  ) {
    throw bad();
  }
  return data;
}
export function cleanPreferences(input = {}) {
  const allowed = [
    'olvos-theme',
    'olvos-currency',
    'olvos-accent',
    'olvos-density',
    'olvos-overview-layout-v4',
    'olvos-overview-preset',
    'olvos-page-layouts',
    'olvos-named-views-v1',
    'olvos-chart-styles-v2',
    'olvos-text-size',
    'olvos-gains',
    'olvos-hero-range',
    'olvos-locale',
    'olvos-preset',
    'olvos-detail',
    'olvos-holdings-columns',
  ];
  const saved = input || {};
  return Object.fromEntries(
    allowed.filter(key => typeof saved[key] === 'string' && saved[key].length <= 100000).map(key => [key, saved[key]]),
  );
}
/** `plain` is the data as JSON bytes: the objects it came from are free again while it is packed. */
async function encrypt(plain, password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
    throw Error('Use a backup password of 12–1,024 characters.');
  }
  const salt = randomBytes(16),
    iv = randomBytes(12),
    key = await derive(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    if (plain.length > MAX_BYTES) throw Error('This backup holds more data than Olvos supports (160 MB).');
    const bytes = await pack(plain);
    if (Math.ceil(bytes.length / 3) * 4 > MAX_ENVELOPE) {
      throw Error('This backup is larger than Olvos can read again (40 MB packed), so none was saved.');
    }
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return {
      format,
      version: 1,
      kdf: 'scrypt-N32768-r8-p1',
      cipher: 'AES-256-GCM',
      compression: 'gzip',
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: encrypted.toString('base64'),
    };
  } finally {
    key.fill(0);
  }
}
async function decrypt(envelope, password) {
  if (
    envelope?.format !== format ||
    envelope.version !== 1 ||
    envelope.kdf !== 'scrypt-N32768-r8-p1' ||
    envelope.cipher !== 'AES-256-GCM' ||
    // Backups made before compression don't name one.
    ![undefined, 'gzip'].includes(envelope.compression) ||
    typeof password !== 'string' ||
    password.length > 1024
  ) {
    throw bad();
  }
  const bytes = (value, length) => {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw bad();
    const b = Buffer.from(value, 'base64');
    if (length && b.length !== length) throw bad();
    return b;
  };
  const salt = bytes(envelope.salt, 16),
    iv = bytes(envelope.iv, 12),
    tag = bytes(envelope.tag, 16);
  if (typeof envelope.data !== 'string' || envelope.data.length > MAX_ENVELOPE) throw bad();
  const encrypted = bytes(envelope.data),
    key = await derive(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    cipher.setAuthTag(tag);
    const decrypted = Buffer.concat([cipher.update(encrypted), cipher.final()]);
    const plain = envelope.compression ? await unpack(decrypted, { maxOutputLength: MAX_BYTES }) : decrypted;
    return validateBackup(withUnreadApart(JSON.parse(plain.toString('utf8'))));
  } catch {
    throw Error('Could not unlock this backup. Check the password and file integrity. Nothing was restored.');
  } finally {
    key.fill(0);
  }
}
const counted = data => ({
  accounts: data.workspace.accounts.length,
  transactions: data.workspace.transactions.length,
  connections: data.connections.length,
  archives: data.archives.length,
  records: data.records.length,
  imports: data.imports.length,
  details: data.details.length,
  runs: data.runs.length,
  valuations: data.valuations.length,
  // Goals, budgets, plans, rules and the other things people type in.
  settings: data.cache.length,
});

/**
 * Restores `data` into a scratch copy inside `directory`, reads it back and compares what came back with what went
 * in; the copy is removed either way. Throws when anything is missing, so a backup that can't be restored never
 * counts.
 */
export function rehearseRestore(data, directory) {
  const scratch = mkdtempSync(resolve(directory, '.restore-check-'));
  try {
    const copy = createStore(scratch);
    try {
      copy.transaction(() => copy.backup.replace(data));
      const want = counted(data);
      const back = copy.backup.snapshot(true);
      const got = counted(back);
      const missing = Object.keys(want).filter(key => want[key] !== got[key]);
      // The keys inside the values that came back open there too.
      const restored = new Set(data.cache.map(c => c.id));
      if ((data.secrets ?? []).filter(s => restored.has(s.id)).length !== back.secrets.length) missing.push('keys');
      if (missing.length) throw Error(`A test restore of the backup came back incomplete (${missing.join(', ')}).`);
      return got;
    } finally {
      copy.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** `log(event, details)` is told when a kept value couldn't be read. */
export function createBackups(store, { log = () => {} } = {}) {
  const revision = () => hash(store.backup.snapshot(true));
  const summary = data => ({
    accounts: data.workspace.accounts.length,
    transactions: data.workspace.transactions.length,
    connections: data.connections.length,
    archives: data.archives.length,
    historyRecords: data.records.length,
    statementImports: data.imports.length,
    credentialsIncluded: data.connections.some(c => c.credentials),
    // The kinds of saved values this version can't read: a restore brings back everything but these.
    unread: unreadKinds(data.unread),
    createdAt: data.createdAt,
  });
  return {
    /**
     * An encrypted backup. What this version couldn't read is named beside it as `unread`, which is no part of the file:
     * a copy saved with it is still read.
     */
    async export(input) {
      const data = withUnreadApart({
        format: DATA_FORMAT,
        version: 2,
        createdAt: new Date().toISOString(),
        ...store.backup.snapshot(input.includeCredentials !== false),
        preferences: cleanPreferences(input.preferences),
      });
      const unread = unreadKinds(data.unread);
      if (unread.length) log('backup_values_unread', { values: [...new Set(unread.map(u => u.kind))].join(', ') });
      try {
        validateBackup(data);
      } catch (error) {
        log('backup_refused', { part: error.part });
        // Its general message is about restoring.
        if (error.message !== bad().message) throw error;
        throw Error(
          `Olvos could not make a backup it would accept again (${error.part}), so none was saved. Please report this.`,
          { cause: error },
        );
      }
      const backup = await encrypt(Buffer.from(JSON.stringify(data)), input.password);
      return unread.length ? { ...backup, unread } : backup;
    },
    /** Decrypts a backup and restores it into a scratch copy in `directory` (rehearseRestore), naming what it can't read. */
    async rehearse(input) {
      const data = await decrypt(input.backup, input.password);
      return { ...rehearseRestore(data, input.directory), unread: unreadKinds(data.unread) };
    },
    async inspect(input) {
      const data = await decrypt(input.backup, input.password);
      return { summary: summary(data), fingerprint: hash(data), expectedRevision: revision() };
    },
    async restore(input) {
      const data = await decrypt(input.backup, input.password);
      if (hash(data) !== input.fingerprint || revision() !== input.expectedRevision) {
        throw fail('The backup or workspace changed since review. Review the restore again.', 409);
      }
      store.transaction(() => store.backup.replace(data));
      return { workspace: store.get(), preferences: cleanPreferences(data.preferences), summary: summary(data) };
    },
  };
}
