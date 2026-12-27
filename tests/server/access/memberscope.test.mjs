// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A member sees only their own accounts' data: details a connection keeps for all its accounts together are theirs
// only when the connection is theirs alone. Synthetic data only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const account = (id, externalAccountId, owners) => ({
  id,
  name: id,
  institution: 'Example Broker',
  kind: 'Investments',
  currency: 'USD',
  amount: '100.00',
  asOf: '2026-03-01',
  fx: '1',
  fxDate: '2026-03-01',
  owners,
  source: { providerId: 'snaptrade', connectionId: 'shared', externalAccountId, asOf: '2026-03-01T00:00:00.000Z' },
});

test('details kept for a whole connection reach a member only when the connection is theirs alone', async () => {
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [account('admins', 'x1', { admin: 100 }), account('mine', 'x2', { m1: 100 })],
    });
    store.sources.put({ id: 'shared', providerId: 'snaptrade', label: 'Broker' });
    store.sources.putDetails('shared', { positions: [{ symbol: 'THEIRS', quantity: '5' }], trades: [], balances: [] });
    const member = { id: 'm1', role: 'member', mode: 'me' };
    const admin = { id: 'admin', role: 'admin', mode: 'household' };
    assert.equal(
      asViewer(member, () => store.sources.details('shared')),
      null,
    );
    assert.equal(asViewer(admin, () => store.sources.details('shared')).positions[0].symbol, 'THEIRS');
    // Split by account, a member gets their own part only.
    store.sources.putDetails('shared', {
      accounts: [
        { accountExternalId: 'x1', positions: [{ symbol: 'THEIRS', quantity: '5' }] },
        { accountExternalId: 'x2', positions: [{ symbol: 'MINE', quantity: '1' }] },
      ],
    });
    const own = asViewer(member, () => store.sources.details('shared'));
    assert.deepEqual(
      own.accounts.map(d => d.accountExternalId),
      ['x2'],
    );
    // A connection whose accounts are all the member's own is theirs: its details reach them whole.
    store.save({
      ...emptyWorkspace(),
      accounts: [account('first', 'x1', { m1: 100 }), account('second', 'x2', { m1: 100 })],
    });
    store.sources.putDetails('shared', { positions: [{ symbol: 'MINE', quantity: '1' }], trades: [], balances: [] });
    assert.equal(asViewer(member, () => store.sources.details('shared')).positions[0].symbol, 'MINE');
  });
});
