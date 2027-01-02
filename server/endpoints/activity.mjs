// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the activity record says about a change.

/** What a change is called in the activity record, with the source's name and provider; never amounts or credentials. */
export function activityOf(store, path, input) {
  const source = id => {
    const c = id ? store.sources.get(id) : null;
    return c ? { source: c.label, provider: c.providerId } : {};
  };
  const accountSource = id => source(store.accounts().accounts.find(a => a.id === id)?.source?.connectionId);
  switch (path) {
    case '/api/sources/connect':
      return input.connectionId
        ? { kind: 'source-reconnected', detail: source(input.connectionId) }
        : {
            kind: 'source-added',
            detail: { source: String(input.label ?? '').slice(0, 80), provider: input.providerId },
          };
    case '/api/sources/configure':
      return { kind: 'source-changed', detail: source(input.connectionId) };
    case '/api/sources/disconnect':
      return { kind: 'source-disconnected', detail: source(input.connectionId) };
    case '/api/sources/remove':
      return { kind: 'source-removed', detail: source(input.connectionId) };
    case '/api/sources/forget-account':
      return { kind: 'account-forgotten', detail: accountSource(input.accountId) };
    case '/api/export/transactions':
      return { kind: 'exported', detail: { what: 'transactions' } };
    case '/api/export/all':
      return { kind: 'exported', detail: { what: 'everything' } };
    case '/api/export/pack':
      return { kind: 'exported', detail: { what: 'pack' } };
    case '/api/export/tax':
      return { kind: 'exported', detail: { what: 'tax' } };
    case '/api/backups/latest':
      return { kind: 'exported', detail: { what: 'backup', credentials: true } };
    case '/api/workspace/reset':
      return { kind: 'workspace-replaced' };
    case '/api/backups/export':
      return { kind: 'exported', detail: { what: 'backup', credentials: input.includeCredentials !== false } };
    case '/api/backups/restore':
      return { kind: 'restored' };
    case '/api/workspace/replace':
      return { kind: 'workspace-replaced' };
    case '/api/erase':
      return { kind: 'erased' };
    default:
      return null;
  }
}
