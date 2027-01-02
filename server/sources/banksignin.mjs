// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A bank's own sign-in: sending the person to it, and taking them back with the one-time state that was sent.
import { randomUUID } from 'node:crypto';

import { fail } from '../lib/errors.mjs';

/** `authorize` gives the bank's address; `callback` takes what it sends back. */
export function createBankSignIn(core) {
  const { store, now, timestamp, get, connectorFor, run, userMessage, context } = core;

  return {
    /** Bank-redirect sources: get the bank's sign-in URL. The bank sends the user back to `redirectUrl`. */
    async authorize(input) {
      const connection = get(input.connectionId);
      const connector = connectorFor(connection);
      if (connector.manifest.auth.type !== 'redirect') throw fail('This source does not use a bank sign-in.');
      if (
        typeof input.redirectUrl !== 'string' ||
        !(
          /^https:\/\//.test(input.redirectUrl) ||
          /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(input.redirectUrl)
        )
      ) {
        throw fail('Invalid redirect URL.');
      }
      const state = randomUUID();
      let result;
      try {
        result = await connector.authorize(context(connection, { state, redirectUrl: input.redirectUrl }));
      } catch (error) {
        throw Object.assign(fail(userMessage(error, 'Could not start the bank sign-in. Try again.')), {
          data: error.data,
        });
      }
      store.sources.put({
        // As it is now: renamed, or removed, while the bank was asked.
        ...get(connection.id),
        status: 'authorizing',
        pendingAuth: { state, pending: result.pending ?? null, redirectUrl: input.redirectUrl, startedAt: timestamp() },
      });
      return { url: result.url };
    },

    /** Called when the bank redirects back with ?state=…&code=… (or ?error=…). */
    async callback(query) {
      // Match the sign-in by the one-time state. A provider that can't echo it back says so in its connector: only
      // then is the one sign-in started in the last 30 minutes taken without it.
      const recent = store.sources
        .list()
        .filter(c => c.pendingAuth && Date.parse(c.pendingAuth.startedAt) + 30 * 60_000 >= now().getTime());
      const alone = recent.length === 1 && connectorFor(recent[0]).manifest.auth.stateless ? recent[0] : undefined;
      const connection =
        store.sources.list().find(c => c.pendingAuth?.state && c.pendingAuth.state === query.state) ||
        (query.state ? undefined : alone);
      if (!connection) throw fail('This bank sign-in link has expired. Start connecting again.', 400);
      if (Date.parse(connection.pendingAuth.startedAt) + 30 * 60_000 < now().getTime()) {
        throw fail('The bank sign-in took too long. Start connecting again.');
      }
      const connector = connectorFor(connection);
      const generation = store.generation();
      /** The source as it is now, if this is still the sign-in it waits for: not removed, disconnected or started again. */
      const waiting = () => {
        const current = store.sources.list().find(c => c.id === connection.id);
        const same = current?.pendingAuth?.state === connection.pendingAuth.state && generation === store.generation();
        if (!same) throw fail('This source changed during the bank sign-in. Start connecting again.', 409);
        return current;
      };
      let result;
      try {
        result = await connector.complete(
          context(connection, {
            pending: connection.pendingAuth.pending,
            redirectUrl: connection.pendingAuth.redirectUrl,
          }),
          query,
        );
      } catch (error) {
        const message = userMessage(error, 'The bank sign-in could not be completed. Try again.');
        // Without the one-time state it may not be the person's own return, so it ends nothing.
        if (!query.state) return { connectionId: connection.id, error: message };
        store.sources.put({ ...waiting(), status: 'error', pendingAuth: null, lastError: message });
        run(connection.id, 'authorize', 'error', timestamp(), message);
        return { connectionId: connection.id, error: message };
      }
      store.sources.put(
        {
          ...waiting(),
          status: 'configured',
          pendingAuth: null,
          consentExpiresAt: result.consentExpiresAt ?? null,
          lastError: null,
        },
        result.credentials,
      );
      run(connection.id, 'authorize', 'success', timestamp());
      return { connectionId: connection.id };
    },
  };
}
