// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// node:crypto for the demo: hashes and random values. Sealing keys isn't offered, so a source can't be connected here.
import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { scrypt as derive } from '@noble/hashes/scrypt.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';

import { missing } from './system.mjs';

const HASHES = { sha1, sha256, sha512 };
const bytes = value => (typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value));
const given = (value, encoding) => (encoding ? Buffer.from(value).toString(encoding) : Buffer.from(value));
const running = hash => ({
  update(value) {
    hash.update(bytes(value));
    return this;
  },
  digest: encoding => given(hash.digest(), encoding),
});

export const createHash = name => running(HASHES[name].create());
export const createHmac = (name, key) => running(hmac.create(HASHES[name], bytes(key)));
export const randomUUID = () => globalThis.crypto.randomUUID();
export const randomBytes = size => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));
export const timingSafeEqual = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
export const scryptSync = (secret, salt, size, { N = 16_384, r = 8, p = 1 } = {}) =>
  Buffer.from(derive(bytes(secret), bytes(salt), { N, r, p, dkLen: size }));

export const constants = {};
export const createCipheriv = missing;
export const createDecipheriv = missing;
export const createPrivateKey = missing;
export const createPublicKey = missing;
export const createSign = missing;
export const scrypt = missing;
export const sign = missing;
export const verify = missing;
