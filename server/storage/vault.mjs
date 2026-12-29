// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Credential encryption at rest: AES-256-GCM with a per-installation key in DATA_DIR/source-key (0600),
// bound to the connection ID so sealed secrets cannot be swapped between connections.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** The most one connection may keep, as JSON: keys of a few kilobytes, and what a bank's sign-in names beside them. */
const MAX_CREDENTIALS = 1_000_000;
/**
 * Whether a value is what a connection keeps sealed: its keys, and what a connector stores beside them, such as the
 * accounts a bank's sign-in shared (a list) or a token it wasn't given (null); a source of files keeps none ({}). A
 * backup carries all of it.
 */
export const isCredentials = value =>
  Boolean(value) &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  JSON.stringify(value).length <= MAX_CREDENTIALS;

export function createVault(directory) {
  let key;
  function getKey() {
    if (key) return key;
    const path = resolve(directory, 'source-key');
    try {
      key = readFileSync(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const bytes = randomBytes(32);
      try {
        writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      key = readFileSync(path);
    }
    if (key.length !== 32) throw Error('Invalid source encryption key. Restore source-key from a secure backup.');
    chmodSync(path, 0o600);
    return key;
  }
  return {
    seal(value, connectionId) {
      const iv = randomBytes(12),
        cipher = createCipheriv('aes-256-gcm', getKey(), iv);
      cipher.setAAD(Buffer.from(connectionId));
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return [iv, cipher.getAuthTag(), encrypted].map(b => b.toString('base64')).join('.');
    },
    open(value, connectionId) {
      const [iv, tag, encrypted] = value.split('.').map(s => Buffer.from(s, 'base64'));
      const decipher = createDecipheriv('aes-256-gcm', getKey(), iv);
      decipher.setAAD(Buffer.from(connectionId));
      decipher.setAuthTag(tag);
      return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8'));
    },
  };
}
