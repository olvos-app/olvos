// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Scoped, revocable access credentials; legacy MCP hashes and rate windows migrate in place outside backups.
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { fail } from '../lib/errors.mjs';
import { isRecords, kept } from '../lib/kept.mjs';

const KEY = kept('mcp:tokens', 'tokens', v => isRecords(v, 'id', 'hash'), { apart: true });
const digest = token => createHash('sha256').update(token).digest('hex');
const visible = ({ hash: _, ...token }) => token;

export function createAccessTokens(store, { now = () => Date.now() } = {}) {
  const saved = () => {
    const tokens = store.auth.get(KEY) ?? [];
    if (tokens.some(token => !token.scopes)) {
      for (const token of tokens) token.scopes ??= ['mcp'];
      store.auth.put(KEY, tokens);
    }
    return tokens;
  };
  return {
    list: () => saved().map(visible),
    create({ name, scopes = ['mcp'] } = {}) {
      if (typeof name !== 'string' || !/^[\p{L}\p{N} ._-]{1,60}$/u.test(name.trim())) {
        throw fail('Use a token name of 1–60 letters, numbers, spaces, dots, underscores or dashes.');
      }
      if (
        !Array.isArray(scopes) ||
        !scopes.length ||
        new Set(scopes).size !== scopes.length ||
        scopes.some(scope => !['mcp', 'read'].includes(scope))
      ) {
        throw fail('Select MCP, REST read, or both scopes.');
      }
      const tokens = saved();
      if (tokens.length >= 100) throw fail('Revoke an unused token before creating another.');
      const secret = `olvos_${randomBytes(32).toString('base64url')}`;
      const token = {
        id: randomUUID(),
        name: name.trim(),
        scopes,
        createdAt: new Date(now()).toISOString(),
        lastUsedAt: null,
        hash: digest(secret),
      };
      store.auth.put(KEY, [...tokens, token]);
      store.activity.record('mcp_token_created', { name: token.name });
      return { token: visible(token), secret };
    },
    revoke({ id } = {}) {
      const tokens = saved();
      const token = tokens.find(token => token.id === id);
      if (!token) throw fail('Token not found.');
      store.auth.put(
        KEY,
        tokens.filter(token => token.id !== id),
      );
      store.auth.delete(`mcp:rate:${id}`);
      store.activity.record('mcp_token_revoked', { name: token.name });
      return { revoked: true };
    },
    authorize(header, scope = 'mcp') {
      if (typeof header !== 'string' || !/^Bearer olvos_[A-Za-z0-9_-]{43}$/.test(header)) return null;
      const tokens = saved();
      const token = tokens.find(token => token.hash === digest(header.slice(7)));
      if (!token || !token.scopes.includes(scope)) return null;
      const key = `mcp:rate:${token.id}`;
      const prior = store.auth.get(key);
      const rate = prior && now() - prior.start < 60_000 ? prior : { start: now(), count: 0 };
      if (rate.count >= 60) return { limited: true };
      store.auth.put(key, { ...rate, count: rate.count + 1 }, rate.start + 60_000);
      token.lastUsedAt = new Date(now()).toISOString();
      store.auth.put(KEY, tokens);
      return visible(token);
    },
  };
}
