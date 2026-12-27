// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Statement import for every connector: the source's importer parses the file, a preview sorts new, duplicate and
// conflicting rows, then they apply atomically into the history archive.
import { randomUUID } from 'node:crypto';

import { currentViewer } from '../access/viewer.mjs';
import { connectors as defaultConnectors } from '../connectors/index.mjs';
import { corrects, recordIdentity, recordsAgree, tradePositionId } from '../storage/history.mjs';
import { readStatementFile } from './files.mjs';

export function createStatements(store, { connectors = defaultConnectors } = {}) {
  // Each connector can register file importers; the archive's provider decides which apply.
  const importerFor = (archive, id) => {
    const connector = connectors.get(archive.providerId);
    const importer = connector?.importers.find(i => !id || i.id === id);
    if (!importer) throw Error('This source has no statement importer.');
    importer.check?.(archive);
    return importer;
  };
  const previews = new Map();
  const mine = id => {
    const preview = previews.get(id);
    return preview && preview.person === (currentViewer()?.id ?? null) ? preview : null;
  };
  const makePreview = (archiveId, parsed) => {
    const rows = [],
      seen = new Map(),
      provider = store.history.get(archiveId)?.providerId,
      existingTrades = store.history.records(archiveId, 'trade');
    for (const entry of parsed.entries) {
      const identity = recordIdentity(entry.kind, entry.record),
        saved = store.history.find(archiveId, entry.kind, identity),
        prior = seen.get(`${entry.kind}:${identity}`);
      let status = saved
        ? recordsAgree(entry.kind, saved.record, entry.record) ||
          corrects(provider, entry.kind, saved.record, entry.record)
          ? 'duplicate'
          : 'conflict'
        : prior
          ? recordsAgree(entry.kind, prior, entry.record)
            ? 'duplicate'
            : 'conflict'
          : 'new';
      if (
        status === 'new' &&
        entry.kind === 'trade' &&
        existingTrades.some(
          old =>
            tradePositionId(old.record) === tradePositionId(entry.record) &&
            old.record.closedAt.slice(0, 10) === entry.record.closedAt.slice(0, 10),
        )
      ) {
        status = 'conflict';
      }
      seen.set(`${entry.kind}:${identity}`, entry.record);
      rows.push({ ...entry, identity, status, ...(status === 'conflict' && saved ? { saved: saved.record } : {}) });
    }
    return rows;
  };
  return {
    async preview(input) {
      const archive = store.history.get(input.archiveId);
      if (!archive) throw Error('Choose a verified source account or saved history archive.');
      const importer = importerFor(archive, input.importerId);
      const generation = store.generation(),
        file = await readStatementFile(input),
        parsed = importer.parse(file, {
          ...input,
          archive,
          saved: store.history.records(input.archiveId, 'activity').map(row => row.record),
        });
      if (generation !== store.generation()) throw Error('The workspace changed. Preview the file again.');
      const rows = makePreview(input.archiveId, parsed),
        id = randomUUID(),
        createdAt = new Date().toISOString();
      for (const [key, value] of previews) if (value.expires < Date.now()) previews.delete(key);
      const person = currentViewer()?.id ?? null;
      if ([...previews.values()].filter(value => value.person === person).length >= 5) {
        throw Error('Close an older statement preview before uploading another.');
      }
      previews.set(id, {
        // A preview is its maker's: no one else applies or discards it.
        person,
        archiveId: input.archiveId,
        parsed,
        rows,
        generation,
        expires: Date.now() + 15 * 60000,
        fingerprint: parsed.fingerprint,
      });
      return {
        id,
        archiveId: input.archiveId,
        createdAt,
        rows,
        errors: parsed.errors,
        ignored: parsed.ignored,
        warnings: parsed.warnings,
        counts: {
          new: rows.filter(r => r.status === 'new').length,
          duplicates: rows.filter(r => r.status === 'duplicate').length,
          conflicts: rows.filter(r => r.status === 'conflict').length,
          invalid: parsed.errors.length,
        },
      };
    },
    apply(input) {
      const preview = mine(input.previewId);
      if (!preview || preview.expires < Date.now() || preview.generation !== store.generation()) {
        throw Error('This statement preview expired or the workspace changed. Preview it again.');
      }
      if (!store.history.get(preview.archiveId)) throw Error('The history archive was removed.');
      const rows = makePreview(preview.archiveId, preview.parsed),
        conflicts = rows.filter(r => r.status === 'conflict').length;
      if ((conflicts || preview.parsed.errors.length) && input.skipProblems !== true) {
        throw Error('Resolve invalid/conflicting rows, or explicitly choose to skip them. Nothing was imported.');
      }
      const batchId = randomUUID();
      let added = 0,
        duplicates = 0;
      store.transaction(() => {
        for (const row of rows) {
          if (row.status === 'conflict') continue;
          const status = store.history.put(preview.archiveId, row.kind, row.record, { type: 'statement', batchId });
          if (status === 'conflict') throw Error('Saved history changed during import. Preview the statement again.');
          if (status === 'new') added++;
          else duplicates++;
        }
        store.history.receipt({
          id: batchId,
          archiveId: preview.archiveId,
          fingerprint: preview.fingerprint,
          importedAt: new Date().toISOString(),
          added,
          duplicates,
          skipped: conflicts + preview.parsed.errors.length,
          dateFormat: input.dateFormat || 'reviewed',
          period: preview.parsed.period,
          // Only a statement with its Closed Positions table vouches for the positions closed in its period.
          closedPositions: Boolean(preview.parsed.closedPositions),
          partial: conflicts + preview.parsed.errors.length > 0,
          // A closed trade left out says nothing about deposits: only a skipped movement, or a row that couldn't be read.
          cashPartial:
            preview.parsed.errors.length > 0 || rows.some(r => r.status === 'conflict' && r.kind === 'activity'),
        });
      });
      previews.delete(input.previewId);
      return { added, duplicates, skipped: conflicts + preview.parsed.errors.length, archiveId: preview.archiveId };
    },
    discard(input) {
      if (mine(input.previewId)) previews.delete(input.previewId);
      return { discarded: true };
    },
  };
}
