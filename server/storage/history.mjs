// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// History archive: per provider account, deduplicated trades, cash activity, daily balances and
// valuations from APIs and imported statements. Survives disconnecting or removing a source.
import { createHash } from 'node:crypto';

import { currencies, dateValid, minor } from '../../shared/core/domain.mjs';
import { utcDay } from '../../shared/core/period.mjs';
export const hash = value =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
export function decimal(value) {
  const s = String(value);
  const m = /^(-?)(\d{1,16})(?:\.(\d{1,18}))?(?:e([+-]?\d{1,2}))?$/i.exec(s);
  if (!m || Math.abs(Number(m[4] || 0)) > 18) throw Error('Invalid decimal value.');
  let digits = m[2] + (m[3] || ''),
    scale = (m[3] || '').length - Number(m[4] || 0);
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }
  if (scale >= digits.length) digits = '0'.repeat(scale - digits.length + 1) + digits;
  const whole = (scale ? digits.slice(0, -scale) : digits).replace(/^0+(?=\d)/, '');
  const fraction = scale ? digits.slice(-scale).replace(/0+$/, '') : '';
  return (m[1] && (whole !== '0' || fraction) ? '-' : '') + whole + (fraction ? `.${fraction}` : '');
}
const identifier = v => typeof v === 'string' && v.length > 0 && v.length <= 200;
export function tradePositionId(record) {
  if (record.positionId !== undefined) return String(record.positionId);
  try {
    return String(JSON.parse(record.externalId)[0]);
  } catch {
    throw Error('A closed trade needs a stable position identifier.');
  }
}
export function recordIdentity(kind, record) {
  if (kind === 'trade') {
    return hash([
      'trade',
      tradePositionId(record),
      new Date(record.closedAt).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      decimal(record.quantity),
    ]);
  }
  if (kind === 'ledger') return hash(['ledger', record.externalId]);
  // One reading of a copy's running totals a day: the day's last read stands for it.
  if (kind === 'copy') return hash(['copy', record.copyId, record.observedAt.slice(0, 10)]);
  if (kind === 'coverage') return hash(['coverage', record.observedAt, record.from, record.to]);
  if (kind === 'balance') return record.date;
  if (kind === 'valuation') return record.asOf;
  if (kind === 'activity') {
    return record.externalId
      ? hash(['activity', record.externalId])
      : hash([
          'activity',
          record.date,
          record.kind,
          record.amount,
          record.currency,
          record.description,
          record.positionId || '',
        ]);
  }
  throw Error('Unsupported history record type.');
}
export function validateRecord(kind, r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw Error('Invalid historical record.');
  const money = (value, currency) => {
    if (!Object.hasOwn(currencies, currency) || typeof value !== 'string') {
      throw Error('Invalid historical currency or amount.');
    }
    minor(value, currencies[currency]);
  };
  const date = value => {
    if (typeof value !== 'string' || !dateValid(value.slice(0, 10)) || !Number.isFinite(Date.parse(value))) {
      throw Error('Invalid historical date.');
    }
  };
  if (kind === 'ledger') {
    if (!identifier(r.externalId) || !dateValid(r.date) || !['booking', 'reported'].includes(r.dateBasis)) {
      throw Error('Invalid original transaction evidence.');
    }
    money(r.amount, r.currency);
  } else if (kind === 'coverage') {
    if (
      !dateValid(r.from) ||
      !dateValid(r.to) ||
      r.from > r.to ||
      !['complete', 'partial', 'missing'].includes(r.status) ||
      !['booking', 'reported'].includes(r.dateBasis) ||
      !Number.isSafeInteger(r.pendingCount) ||
      r.pendingCount < 0 ||
      !Number.isSafeInteger(r.count) ||
      r.count < 0 ||
      !/^[a-f0-9]{64}$/.test(r.digest)
    ) {
      throw Error('Invalid transaction coverage.');
    }
    date(r.observedAt);
  } else if (kind === 'trade') {
    if (!identifier(tradePositionId(r)) || !identifier(r.name) || !['Long', 'Short'].includes(r.direction)) {
      throw Error('Invalid closed trade.');
    }
    date(r.openedAt);
    date(r.closedAt);
    if (Date.parse(r.openedAt) > Date.parse(r.closedAt)) throw Error('Trade closes before it opens.');
    decimal(r.quantity);
    if (Number(r.quantity) <= 0) throw Error('Trade quantity must be positive.');
    money(r.invested, r.currency);
    money(r.pnl, r.currency);
    if (r.fees !== null && r.fees !== undefined) money(r.fees, r.currency);
  } else if (kind === 'activity') {
    if (
      ![
        'Deposit',
        'Withdrawal',
        'Dividend',
        'Fee',
        'Tax',
        'Interest',
        'Transfer',
        'Adjustment',
        'TradeOpen',
        'TradeClose',
        'CopyTransfer',
        'Staking',
      ].includes(r.kind) ||
      !identifier(r.description)
    ) {
      throw Error('Invalid cash activity.');
    }
    date(r.date);
    money(r.amount, r.currency);
  } else if (kind === 'balance') {
    if (!dateValid(r.date) || !Array.isArray(r.accounts) || r.accounts.length > 500) {
      throw Error('Invalid historical balance.');
    }
    for (const a of r.accounts) {
      if (a.total !== null) money(a.total, a.currency);
    }
  } else if (kind === 'valuation') {
    date(r.asOf);
    money(r.amount, r.currency);
  } else if (kind === 'copy') {
    if (!identifier(r.copyId) || !identifier(r.name)) throw Error('Invalid copy reading.');
    // Days are read off the timestamp's text, so it is kept in UTC.
    date(r.observedAt);
    if (!r.observedAt.endsWith('Z')) throw Error('Invalid copy reading.');
    money(r.deposited, r.currency);
    if (r.withdrawn !== null) money(r.withdrawn, r.currency);
  } else {
    throw Error('Unsupported history record type.');
  }
  return r;
}
// Statements carry whole seconds; the API adds milliseconds. Compare times at second precision.
const sameSecond = (a, b) => Math.floor(Date.parse(a) / 1000) === Math.floor(Date.parse(b) / 1000);
export function recordsAgree(kind, a, b) {
  if (kind === 'trade') {
    return (
      ['invested', 'pnl', 'currency', 'direction'].every(k => a[k] === b[k]) &&
      sameSecond(a.openedAt, b.openedAt) &&
      decimal(a.quantity) === decimal(b.quantity) &&
      (a.fees == null || b.fees == null || a.fees === b.fees)
    );
  }
  if (kind === 'activity') {
    // A merger leg saved as unknown stays unknown: it may have been refused on evidence (cash in lieu, warrants, an
    // unreadable payment) that a later statement doesn't repeat, and one leg read alone proves nothing.
    if (
      a.corporateAction?.type === 'unknown' &&
      ['exchange', 'exchangeIn', 'cashMerger'].includes(b.corporateAction?.type)
    ) {
      return false;
    }
    return (
      a.amount === b.amount &&
      a.currency === b.currency &&
      // A row saved as unknown may be read as another kind (a bond's maturity is a sale).
      (a.kind === b.kind || a.corporateAction?.type === 'unknown') &&
      sameSecond(a.date, b.date) &&
      JSON.stringify(a.split) === JSON.stringify(b.split) &&
      // The same row read again agrees. One saved as unknown may be read now, its units counted differently too;
      // evidence that was read never changes.
      (JSON.stringify(a.corporateAction) === JSON.stringify(b.corporateAction) ||
        a.corporateAction?.type === 'unknown') &&
      // An unread row may also move to its own listing (an option, from the share it was filed under).
      [...(a.corporateAction?.type === 'unknown' ? [] : ['symbol', 'price']), 'quantity', 'fees'].every(
        // "1e-7" and "0.0000001" are one quantity.
        field =>
          a[field] == null ||
          b[field] == null ||
          a[field] === b[field] ||
          (field !== 'symbol' && decimal(a[field]) === decimal(b[field])),
      )
    );
  }
  if (kind === 'balance') {
    // When it was read says nothing about the balance.
    const { observedAt: _a, ...one } = a;
    const { observedAt: _b, ...other } = b;
    return JSON.stringify(one) === JSON.stringify(other);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether a day's balance read from the source replaces the one kept: a later read of the same day does, as the day
 * goes on. A statement's balance stays, and one that isn't known never takes the place of one that is.
 */
const laterBalance = (kept, record) =>
  Boolean(record.observedAt) &&
  !(kept.record.observedAt >= record.observedAt) &&
  kept.origins.every(o => o.type === 'api') &&
  !(record.accounts.some(a => a.total === null) && kept.record.accounts.every(a => a.total !== null));

/** Two amounts that are one number, rounded to the coarser one's decimals. */
const sameNumber = (a, b) => {
  if (a == null || b == null) return a == null && b == null;
  const places = Math.min(...[a, b].map(v => String(v).split('.')[1]?.length ?? 0));
  return Number(a).toFixed(places) === Number(b).toFixed(places);
};
/** How many of a record's origins are kept: the first, and the latest ones. */
const MAX_ORIGINS = 100;
/**
 * Whether `read` is `saved` put right, so it replaces it instead of standing against it. IBKR: an amount without a rate
 * was filed under the account's currency. Revolut: income or a deposit taken back was filed as received.
 */
export function corrects(provider, kind, saved, read) {
  const fields = kind === 'trade' ? ['invested', 'pnl', 'fees'] : ['amount'];
  const other = Object.fromEntries(fields.map(field => [field, saved[field]]));
  if (provider === 'ibkr' && ['trade', 'activity'].includes(kind) && saved.currency !== read.currency) {
    return (
      fields.every(field => sameNumber(saved[field], read[field])) &&
      recordsAgree(kind, saved, { ...read, ...other, currency: saved.currency })
    );
  }
  if (provider === 'revolut' && kind === 'activity' && ['Dividend', 'Deposit'].includes(read.kind)) {
    return read.amount === `-${saved.amount}` && recordsAgree(kind, saved, { ...read, ...other });
  }
  return false;
}

export function createHistory(db) {
  const get = id => {
    const r = db.prepare('SELECT payload FROM source_archives WHERE id=?').get(id);
    return r ? JSON.parse(r.payload) : null;
  };
  const records = (id, kind) =>
    db
      .prepare('SELECT payload FROM history_records WHERE archive_id=? AND kind=? ORDER BY identity')
      .all(id, kind)
      .map(r => JSON.parse(r.payload));
  const find = (id, kind, identity) => {
    const row = db
      .prepare('SELECT payload FROM history_records WHERE archive_id=? AND kind=? AND identity=?')
      .get(id, kind, identity);
    return row ? JSON.parse(row.payload) : null;
  };
  const idOf = (providerId, externalAccountId) => hash([providerId, externalAccountId]);
  /** The history of a source's account, made when there is none. `person`: the member whose source first read it. */
  function ensure(providerId, externalAccountId, label, person) {
    const id = idOf(providerId, externalAccountId);
    if (!get(id)) {
      db.prepare('INSERT INTO source_archives VALUES(?,?)').run(
        id,
        JSON.stringify({
          id,
          providerId,
          externalAccountId,
          label,
          createdAt: new Date().toISOString(),
          ...(person ? { person } : {}),
        }),
      );
    }
    return id;
  }
  function put(id, kind, record, origin = { type: 'api' }) {
    validateRecord(kind, record);
    const identity = recordIdentity(kind, record),
      previous = find(id, kind, identity);
    // A copy's totals move: a later read the same day replaces an earlier one, never the other way round.
    if (kind === 'copy' && previous && previous.record.observedAt >= record.observedAt) return 'duplicate';
    const agrees = Boolean(previous) && recordsAgree(kind, previous.record, record);
    if (kind !== 'copy' && previous && !agrees) {
      const later = kind === 'balance' && laterBalance(previous, record);
      if (!later && !corrects(get(id)?.providerId, kind, previous.record, record)) return 'conflict';
    }
    const origins = [...(previous?.origins || [])];
    if (!origins.some(o => o.type === origin.type && o.batchId === origin.batchId)) origins.push(origin);
    if (origins.length > MAX_ORIGINS) origins.splice(1, origins.length - MAX_ORIGINS);
    const normalized =
      kind === 'trade'
        ? { ...previous?.record, ...record, positionId: tradePositionId(record), externalId: identity }
        : { ...record };
    // The latest time it was read stays with it, also when a statement or an older read says the same.
    if (kind === 'balance' && previous?.record.observedAt > (record.observedAt ?? '')) {
      normalized.observedAt = previous.record.observedAt;
    }
    // The same row read again with less in it loses nothing saved. One saved as unknown and read now is replaced whole.
    const reread = previous?.record.corporateAction?.type === 'unknown' && record.corporateAction?.type !== 'unknown';
    if (kind === 'activity' && agrees && !reread) {
      for (const [field, value] of Object.entries(previous.record)) normalized[field] ??= value;
    }
    if (kind === 'trade' && previous) {
      for (const field of ['fees', 'openPrice', 'closePrice', 'instrumentId', 'symbol']) {
        if (normalized[field] == null && previous.record[field] != null) normalized[field] = previous.record[field];
      }
    }
    // Preserve resolved API names when statements only repeat a ticker.
    if (kind === 'trade' && previous?.origins.some(o => o.type === 'api') && origin.type === 'statement') {
      normalized.name = previous.record.name;
      normalized.symbol = previous.record.symbol;
      normalized.instrumentId = previous.record.instrumentId;
    }
    const payload = { record: normalized, origins };
    db.prepare(
      'INSERT INTO history_records VALUES(?,?,?,?) ON CONFLICT(archive_id,kind,identity) DO UPDATE SET payload=excluded.payload',
    ).run(id, kind, identity, JSON.stringify(payload));
    return previous ? 'duplicate' : 'new';
  }
  function ingest(id, details) {
    let conflicts = 0;
    for (const trade of details.trades || []) if (put(id, 'trade', trade, { type: 'api' }) === 'conflict') conflicts++;
    for (const activity of details.activities || []) {
      if (put(id, 'activity', activity, { type: 'api' }) === 'conflict') conflicts++;
    }
    const read = Date.parse(details.fetchedAt);
    const observed = Number.isFinite(read) ? { observedAt: new Date(read).toISOString() } : {};
    for (const balance of details.balances || []) put(id, 'balance', { ...balance, ...observed }, { type: 'api' });
    // A provider that reports only each copy's totals so far, not when money moved: keeping a dated reading of them
    // each time lets later months be told apart.
    for (const copy of details.copies || []) {
      if (copy.deposited == null || !Number.isFinite(read)) continue;
      // A reading is extra evidence: one this read can't express is left out, never failing the rest of the read.
      try {
        put(id, 'copy', {
          copyId: copy.externalId,
          name: copy.name || `Copy ${copy.externalId}`,
          observedAt: new Date(read).toISOString(),
          deposited: copy.deposited,
          withdrawn: copy.withdrawn ?? null,
          currency: copy.currency,
        });
      } catch {
        // Nothing kept for this copy today; the next read tries again.
      }
    }
    return conflicts;
  }
  function compose(id, current = null) {
    const archive = get(id);
    if (!archive) throw Error('Saved history not found.');
    // File-only sources compute closed trades from imported activity (FIFO); they are not stored records.
    const trades = [...records(id, 'trade').map(r => r.record), ...(current?.derived ? current.trades || [] : [])].sort(
        (a, b) => b.closedAt.localeCompare(a.closedAt),
      ),
      balances = records(id, 'balance')
        .map(({ record: { observedAt: _read, ...balance } }) => balance)
        .sort((a, b) => a.date.localeCompare(b.date)),
      activities = records(id, 'activity')
        .map(r => r.record)
        .sort((a, b) => b.date.localeCompare(a.date));
    const dates = [
      ...trades.map(t => t.closedAt.slice(0, 10)),
      ...balances.map(b => b.date),
      ...activities.map(a => a.date.slice(0, 10)),
    ].sort();
    return {
      ...(current || {
        version: 1,
        fetchedAt: archive.createdAt,
        positions: [],
        copies: [],
        warnings: ['Saved history only. Connect and refresh to see current positions.'],
        coverage: {
          from: dates[0] || utcDay(),
          to: dates.at(-1) || utcDay(),
          closedTradesComplete: false,
          lifetimeComplete: false,
        },
      }),
      archiveId: id,
      archived: !current,
      trades,
      balances,
      activities,
      valuations: records(id, 'valuation').map(r => r.record),
      copyTotals: records(id, 'copy')
        .map(r => r.record)
        .sort((a, b) => a.observedAt.localeCompare(b.observedAt)),
      ledger: records(id, 'ledger').map(r => r.record),
      transactionCoverage: records(id, 'coverage').map(r => r.record),
      coverage: {
        ...(current?.coverage || {}),
        apiFrom: current?.coverage?.windowFrom || current?.coverage?.from || null,
        apiTo: current?.coverage?.to || null,
        from: [current?.coverage?.from, dates[0]].filter(Boolean).sort()[0] || utcDay(),
        to: [current?.coverage?.to, dates.at(-1)].filter(Boolean).sort().at(-1) || utcDay(),
        closedTradesComplete: current?.coverage?.closedTradesComplete || false,
        lifetimeComplete: false,
      },
      imports: db
        .prepare('SELECT payload FROM statement_imports WHERE archive_id=? ORDER BY rowid DESC')
        .all(id)
        .map(r => JSON.parse(r.payload)),
    };
  }
  /** Notes whose a history is, kept after its last source is gone, when nothing says so yet (`admin` or a member). */
  function keepFor(id, person) {
    const archive = get(id);
    if (!archive || archive.person || !person) return;
    db.prepare('UPDATE source_archives SET payload=? WHERE id=?').run(JSON.stringify({ ...archive, person }), id);
  }

  return {
    get,
    idOf,
    keepFor,
    ensure,
    find,
    put,
    records,
    ingest,
    compose,
    list: () =>
      db
        .prepare('SELECT payload FROM source_archives')
        .all()
        .map(row => {
          const a = JSON.parse(row.payload);
          return {
            ...a,
            counts: Object.fromEntries(
              db
                .prepare('SELECT kind,count(*) AS n FROM history_records WHERE archive_id=? GROUP BY kind')
                .all(a.id)
                .map(r => [r.kind, r.n]),
            ),
          };
        }),
    rename(id, label) {
      const archive = get(id);
      if (archive) {
        db.prepare('UPDATE source_archives SET payload=? WHERE id=?').run(JSON.stringify({ ...archive, label }), id);
      }
    },
    /** One record, by its identity. Only for entries a person typed, never for evidence from a source. */
    removeRecord(id, kind, identity) {
      return (
        db.prepare('DELETE FROM history_records WHERE archive_id=? AND kind=? AND identity=?').run(id, kind, identity)
          .changes > 0
      );
    },
    remove(id) {
      db.prepare('DELETE FROM history_records WHERE archive_id=?').run(id);
      db.prepare('DELETE FROM statement_imports WHERE archive_id=?').run(id);
      db.prepare('DELETE FROM source_archives WHERE id=?').run(id);
    },
    receipt(value) {
      db.prepare('INSERT INTO statement_imports VALUES(?,?,?)').run(value.id, value.archiveId, JSON.stringify(value));
    },
  };
}
