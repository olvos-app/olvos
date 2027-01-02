// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saving what a source was read as: accounts, their value history and transactions, in one step.
import { randomUUID } from 'node:crypto';

import { overdraftId } from '../../shared/accounts/overdraft.mjs';
import { currencies, dateValid, minor, RATE_DIGITS, validateWorkspace } from '../../shared/core/domain.mjs';
import { fail } from '../lib/errors.mjs';
import { ledgerDigest, ledgerRow } from '../storage/evidence.mjs';
import { hash } from '../storage/history.mjs';
import { cardName, direction, kindFor, startingCategory, unnamed } from './cardrows.mjs';
import { SKIP } from './sourcecore.mjs';

/** Source transactions are signed; workspace transactions are positive with a kind. */
function toWorkspaceTransaction(t, account) {
  // Money into a card or loan is a repayment (a transfer), not income; a card marked as sending purchases as money
  // in is read the other way round (server/sources/cardrows.mjs).
  const { out, amount } = direction(t.amount, account);
  const kind = kindFor(out, account);
  return {
    id: randomUUID(),
    accountId: account.id,
    date: t.date,
    description: cardName(t.description, kind, account),
    amount,
    kind,
    category: t.category || startingCategory(kind),
    externalId: t.externalId,
    sourceEvidence: ledgerRow(t),
    ...(t.pending ? { pending: true } : {}),
    // Kept for categorisation (see server/cashflow/categorization.mjs).
    ...(t.counterparty ? { counterparty: t.counterparty } : {}),
    ...(t.mcc ? { mcc: t.mcc } : {}),
    ...(t.bankCode ? { bankCode: t.bankCode } : {}),
    // Where it was paid, for the spending map.
    ...(t.place ? { place: t.place } : {}),
    ...(Array.isArray(t.bankFields)
      ? { bankFields: t.bankFields.filter(f => typeof f === 'string').slice(0, 30) }
      : {}),
  };
}

/**
 * Kept rows the bank first sent unnamed, updated from a newer sync of the same rows: named when the bank says more,
 * filled-in fields kept either way. Anything a person or a rule called them stays.
 */
export function renamedRows(kept, fetched, account) {
  const byExternal = new Map(fetched.filter(r => !r.pending && r.externalId).map(r => [r.externalId, r]));
  const changed = [];
  for (const row of kept) {
    // Kept with no name of the bank's: it takes the name now sent, or a card's name for what it is (server/sources/cardrows.mjs).
    // Or kept under the bank's own word for the kind of row ("POS purchase") with no payee, when the bank now names
    // one: its details were asked for (a connector may do that in a sync a person starts).
    const now = byExternal.get(row.externalId);
    const fresh =
      now && (unnamed(row.description) || (!row.counterparty && now.counterparty && !row.categoryManual)) ? now : null;
    if (!fresh) continue;
    // A card name follows the kept row's own kind, which may have been settled differently from the fresh copy's.
    const description = unnamed(fresh.description)
      ? cardName(fresh.description, row.originalKind ?? row.kind, account)
      : fresh.description;
    const renamed =
      description !== row.description ||
      (fresh.counterparty && fresh.counterparty !== row.counterparty) ||
      Boolean(fresh.mcc && !row.mcc);
    const sameFields = JSON.stringify(fresh.bankFields ?? null) === JSON.stringify(row.bankFields ?? null);
    if (!renamed && sameFields) continue;
    const next = {
      ...row,
      description,
      ...(fresh.counterparty ? { counterparty: fresh.counterparty } : {}),
      ...(fresh.mcc && !row.mcc ? { mcc: fresh.mcc } : {}),
    };
    if (fresh.bankFields) next.bankFields = fresh.bankFields;
    else delete next.bankFields;
    changed.push(next);
  }
  return changed;
}

/** `apply` saves the accounts chosen from a preview. */
export function createSourceApply(core) {
  const { store, connectors, now, fx, changes, timestamp, get, connectorFor, run, syncedAccounts } = core;
  function applyAccount(w, connection, snapshot, source, accountId, rate) {
    const linked = w.accounts.find(
      a => a.source?.providerId === connection.providerId && a.source?.externalAccountId === source.externalId,
    );
    const destination = accountId === 'new' ? null : w.accounts.find(a => a.id === accountId);
    if (accountId !== 'new' && !destination) throw fail('Choose an existing account or create a new one.');
    if (linked && destination?.id !== linked.id) {
      throw fail('This source account is already linked to an account. Choose that account.');
    }
    if (destination && (destination.currency !== source.currency || destination.kind !== source.kind)) {
      throw fail('The destination must have the same type and currency.');
    }
    // The same connection may name an account anew (a bank's approval was renewed). Once its old name is gone from what
    // the source sends, the person can link it to the account they already have.
    const renamed =
      destination?.source?.connectionId === connection.id &&
      !snapshot.accounts.some(a => a.externalId === destination.source.externalAccountId);
    if (
      destination?.source &&
      !renamed &&
      (destination.source.providerId !== connection.providerId ||
        destination.source.externalAccountId !== source.externalId)
    ) {
      throw fail('That account is linked to another source.');
    }
    if (
      !dateValid(rate.fxDate) ||
      typeof rate.fx !== 'string' ||
      minor(rate.fx, RATE_DIGITS) <= 0n ||
      (source.currency === 'EUR' && Number(rate.fx) !== 1)
    ) {
      throw fail('Enter a valid dated EUR exchange rate.');
    }
    if (destination?.source?.asOf && Date.parse(destination.source.asOf) > Date.parse(source.asOf)) {
      throw fail('This snapshot is older than the saved value. Refresh the source.');
    }
    const single = snapshot.accounts.length === 1;
    // The basis is the source's to say each time: an older one never stays behind.
    // A balance the source now says is no longer unknown.
    const { balanceBasis: _was, balanceUnknown: _unknown, ...kept } = destination ?? {};
    return {
      ...kept,
      id: destination?.id || randomUUID(),
      name: destination?.name || (single ? connection.label : source.name),
      institution: source.institution,
      kind: source.kind,
      // What the source says the account is (a card or a loan, both owed), when it says.
      ...(source.type ? { type: source.type } : {}),
      currency: source.currency,
      amount: source.amount,
      // What this balance counts, when the source says; a source that stops saying leaves it unknown.
      ...(source.balanceBasis ? { balanceBasis: source.balanceBasis } : {}),
      asOf: source.asOf.slice(0, 10),
      fx: rate.fx,
      fxDate: rate.fxDate,
      ...(rate.fxProvider ? { fxProvider: rate.fxProvider } : {}),
      // The institution's logo, when the source knows it (an https image URL, fetched via /api/logo).
      ...(/^https:\/\/[^\s]{4,300}$/.test(source.logo || '') ? { logo: source.logo } : {}),
      // `asOf` is the day the source dates the value (a balance nothing has moved on can be months old); `syncedAt`
      // is when it was last read, which is what says whether it is fresh. Not for a source that hands over a dated
      // snapshot (a daily report, an aggregator's last fetch): reading an old one again doesn't make it today's.
      source: {
        providerId: connection.providerId,
        connectionId: connection.id,
        externalAccountId: source.externalId,
        asOf: source.asOf,
        ...(connectors.get(connection.providerId)?.datedBalances ? {} : { syncedAt: timestamp() }),
      },
    };
  }

  /**
   * The debt beside an account its source says is overdrawn: made the first time, then kept at what is owed, zero once
   * the account is back in credit. Null while there is nothing to keep, or when the person removed it.
   */
  function overdraftLine(w, mappings, account, source) {
    const externalId = overdraftId(source.externalId);
    const line = w.accounts.find(a => a.overdraftOf === account.id);
    // Removed under any name the source has given this account: a renewed approval names it anew.
    const removed = Object.entries(mappings).some(
      ([name, id]) => id === account.id && mappings[overdraftId(name)] === SKIP,
    );
    if (!line && (!source.overdraft || removed || mappings[externalId] === SKIP)) return null;
    const { currency, institution, logo, asOf, fx: rate, fxDate, fxProvider } = account;
    return {
      ...line,
      id: line?.id ?? randomUUID(),
      name: line?.name ?? `${account.name.slice(0, 100)} overdraft`,
      institution,
      kind: 'Debt',
      type: 'overdraft',
      overdraftOf: account.id,
      currency,
      amount: source.overdraft ?? (0).toFixed(currencies[currency]),
      asOf,
      fx: rate,
      fxDate,
      ...(fxProvider ? { fxProvider } : {}),
      ...(logo ? { logo } : {}),
      source: { ...account.source, externalAccountId: externalId },
    };
  }

  const coverageOf = (snapshot, externalId) =>
    snapshot.transactionCoverage?.find(c => c.accountExternalId === externalId);
  /**
   * The rate each account is saved at, by its external ID. A currency without a daily rate keeps the one typed for its
   * account before; a new account in it waits for the person, without holding up the others.
   */
  async function ratesFor(connection, sources, input) {
    const rates = new Map();
    const manual = input.fxMode === 'manual' || (input.fx && input.fxMode !== 'auto');
    const typed = { fx: input.fx, fxDate: input.fxDate };
    let unrated = null;
    for (const s of sources) {
      try {
        rates.set(s.externalId, manual ? typed : await fx.toEUR(s.currency));
      } catch (error) {
        if (!error.noRate) throw error;
        const kept = store
          .accounts()
          .accounts.find(
            a => a.source?.providerId === connection.providerId && a.source.externalAccountId === s.externalId,
          );
        if (kept?.fx && kept.currency === s.currency) {
          rates.set(s.externalId, { fx: kept.fx, fxDate: kept.fxDate, fxProvider: kept.fxProvider });
        } else {
          unrated = error;
        }
      }
    }
    if (unrated && !rates.size) throw unrated;
    return rates;
  }

  /** Saves an account's value in its history, and says which history that is. */
  function keepValuation(connection, source, account) {
    const id = JSON.stringify([connection.providerId, source.externalId, source.asOf]);
    const valuation = {
      // A name full of quotes grows when written out: past what a backup takes, its hash stands for it.
      id: id.length > 240 ? hash(id) : id,
      connectionId: connection.id,
      accountId: account.id,
      amount: source.amount,
      currency: source.currency,
      asOf: source.asOf,
      importedAt: timestamp(),
      ...(source.balanceEvidence ? { balanceEvidence: source.balanceEvidence } : {}),
    };
    store.sources.putValuation(valuation);
    const archive = store.history.ensure(connection.providerId, source.externalId, connection.label, connection.person);
    store.history.put(archive, 'valuation', valuation, { type: 'api' });
    return archive;
  }

  async function apply(input) {
    const connection = get(input.connectionId);
    connectorFor(connection);
    if (connection.status === 'disconnected') throw fail('Reconnect this source before importing.');
    const preview = store.sources.preview(input.previewId);
    if (!preview || preview.connectionId !== connection.id) throw fail('Refresh this source to get a new preview.');
    const snapshot = preview.snapshot;
    const mappings = input.mappings || [
      {
        externalAccountId:
          input.externalAccountId || (snapshot.accounts.length === 1 ? snapshot.accounts[0].externalId : undefined),
        accountId: input.accountId,
      },
    ];
    // Each account once: a list that repeats one would save it again and again.
    if (
      !Array.isArray(mappings) ||
      mappings.length > snapshot.accounts.length ||
      new Set(mappings.map(m => m?.externalAccountId)).size !== mappings.length
    ) {
      throw fail('Choose each source account once.');
    }
    const chosen = mappings.map(m => ({
      ...m,
      source: snapshot.accounts.find(a => a.externalId === m.externalAccountId),
    }));
    if (!chosen.length || chosen.some(m => !m.source)) throw fail('Choose the source account to import.');
    const wanted = chosen.filter(
      m => m.accountId !== SKIP && !preview.appliedAccountIds?.includes(m.source.externalId),
    );
    // An account declined in this review is remembered as declined, so the next review doesn't ask about it again.
    const declined = chosen.filter(m => m.accountId === SKIP).map(m => m.source.externalId);
    if (!wanted.length) {
      if (declined.length) {
        const current = get(connection.id);
        store.sources.put({
          ...current,
          accountMappings: { ...current.accountMappings, ...Object.fromEntries(declined.map(id => [id, SKIP])) },
        });
      }
      return { workspace: store.accounts(), alreadyApplied: true, added: 0 };
    }
    if (Date.parse(preview.expiresAt) < now().getTime()) {
      throw fail('This preview has expired. Refresh before importing.');
    }
    const generation = store.generation();
    const rates = await ratesFor(
      connection,
      wanted.map(m => m.source),
      input,
    );
    // Erased or restored while the rates were asked for: this preview is of what was there before.
    if (generation !== store.generation()) throw fail('The workspace was restored. Refresh again.', 409);
    const todo = wanted.filter(m => rates.has(m.source.externalId));
    const unrated = wanted
      .filter(m => !todo.includes(m))
      .map(
        m => `${m.source.name} wasn’t saved: ${m.source.currency} has no daily exchange rate. Sync again to type one.`,
      );

    // Only the save itself is recorded: nothing else can write while it runs, so the record holds this source's change alone.
    return changes.around({ kind: 'sync', source: connection.id }, () =>
      store.transaction(() => {
        let w = store.accounts();
        if (w.demo) {
          throw fail(
            'Start an empty workspace before importing real financial data. Export any changes you want to keep first.',
          );
        }
        const mappingsOut = { ...connection.accountMappings, ...Object.fromEntries(declined.map(id => [id, SKIP])) };
        const overdraftArchives = {};
        const notes = [];
        let added = 0;
        for (const m of todo) {
          const account = applyAccount(
            w,
            connection,
            snapshot,
            m.source,
            m.accountId ?? mappingsOut[m.source.externalId] ?? 'new',
            rates.get(m.source.externalId),
          );
          w = {
            ...w,
            accounts: w.accounts.some(a => a.id === account.id)
              ? w.accounts.map(a => (a.id === account.id ? account : a))
              : [...w.accounts, account],
          };
          validateWorkspace({ ...w, transactions: [] });
          mappingsOut[m.source.externalId] = account.id;
          // The account is saved before its transactions: a signed-in person may only add transactions to accounts
          // they can see, and a new account isn't one of those until it exists. (All inside the one transaction.)
          store.saveAccounts(w);
          const archive = keepValuation(connection, m.source, account);
          const line = overdraftLine(w, mappingsOut, account, m.source);
          if (line) {
            const isNew = !w.accounts.some(a => a.id === line.id);
            w = { ...w, accounts: [...w.accounts.filter(a => a.id !== line.id), line] };
            store.saveAccounts(w);
            const externalId = line.source.externalAccountId;
            mappingsOut[externalId] = line.id;
            overdraftArchives[externalId] = keepValuation(
              connection,
              { externalId, amount: line.amount, currency: line.currency, asOf: m.source.asOf },
              line,
            );
            if (isNew) {
              notes.push(
                `${account.name} is overdrawn by ${line.amount} ${line.currency}, which now counts as a debt beside it. If you added that debt by hand, remove yours.`,
              );
            }
          }
          const originalRows = (snapshot.transactions || []).filter(
            t => t.accountExternalId === m.source.externalId && !t.pending,
          );
          let evidenceConflict = false;
          for (const t of originalRows) {
            if (store.history.put(archive, 'ledger', ledgerRow(t)) === 'conflict') evidenceConflict = true;
          }
          const coverage = coverageOf(snapshot, m.source.externalId);
          if (coverage) {
            const { unread: _unread, ...period } = coverage;
            const observed = originalRows.filter(t => t.date >= coverage.from && t.date <= coverage.to).map(ledgerRow);
            store.history.put(archive, 'coverage', {
              ...period,
              observedAt: snapshot.fetchedAt,
              status: evidenceConflict ? 'partial' : coverage.status,
              count: observed.length,
              digest: ledgerDigest(observed),
            });
          }
          const rows = (snapshot.transactions || [])
            .filter(t => t.accountExternalId === m.source.externalId)
            .map(t => toWorkspaceTransaction(t, account));
          for (const row of rows) {
            validateWorkspace({ version: 1, demo: false, accounts: [account], transactions: [row] });
          }
          // Booked rows already kept arrive again in the overlap; one kept with no name takes the name the bank now sends.
          store.transactions.update(
            renamedRows(
              store.transactions.forAccount(account.id).filter(t => t.externalId),
              rows,
              account,
            ),
          );
          // Pending transactions are a snapshot: replace the previous set (booked ones arrive with their own IDs).
          store.transactions.removePending(account.id);
          store.transactions.insert(rows.filter(r => r.pending));
          added += store.transactions.insert(
            rows.filter(r => !r.pending),
            { fresh: true },
          ).added; // "new" means booked
        }
        const workspace = store.saveAccounts(w);
        const appliedAccountIds = [...(preview.appliedAccountIds || []), ...todo.map(m => m.source.externalId)];
        store.sources.putPreview({
          ...preview,
          appliedAccountIds,
          appliedAt: appliedAccountIds.length === snapshot.accounts.length ? timestamp() : null,
        });
        store.sources.put({
          ...get(connection.id),
          status: 'ready',
          accountMappings: mappingsOut,
          archiveIds: { ...get(connection.id).archiveIds, ...overdraftArchives },
          lastAppliedAt: timestamp(),
          lastError: null,
          needsReview: false,
          ...(snapshot.transactions
            ? {
                transactionsSyncedAt: snapshot.fetchedAt,
                transactionsSynced: {
                  ...syncedAccounts(connection, w),
                  // One whose transactions couldn't be read keeps its last good day, so the next sync asks from there.
                  ...Object.fromEntries(
                    todo
                      .map(m => m.source.externalId)
                      .filter(id => coverageOf(snapshot, id)?.status !== 'missing')
                      .map(id => [id, snapshot.fetchedAt]),
                  ),
                },
                transactionsUnread: {
                  ...connection.transactionsUnread,
                  ...Object.fromEntries(
                    todo
                      .map(m => coverageOf(snapshot, m.source.externalId))
                      .filter(c => c && c.status !== 'missing')
                      .map(c => [c.accountExternalId, c.unread ?? null]),
                  ),
                },
              }
            : {}),
        });
        run(
          connection.id,
          'import',
          'success',
          timestamp(),
          `Updated ${todo.length} account${todo.length === 1 ? '' : 's'}${added ? `; ${added} new transaction${added === 1 ? '' : 's'}` : ''}.`,
        );
        return { workspace, alreadyApplied: false, added, warnings: [...unrated, ...notes] };
      }),
    );
  }

  return { apply };
}
