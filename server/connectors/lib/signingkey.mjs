// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A private key someone pasted, read only when it is the kind its provider gives out: signing with one made far larger
// than any real one would keep the whole server busy.
import { createPrivateKey } from 'node:crypto';

const MAX_TEXT = 16_000;
const RSA_BITS = [2048, 4096];

/** The key in a PEM text; throws for any other kind than `type` ('rsa', or 'ec' on the P-256 curve). */
export function signingKey(text, type) {
  if (typeof text !== 'string' || text.length > MAX_TEXT) throw Error('Not a key of this kind.');
  const key = createPrivateKey(text);
  const { modulusLength, namedCurve } = key.asymmetricKeyDetails ?? {};
  const fits =
    key.asymmetricKeyType === type &&
    (type === 'rsa' ? modulusLength >= RSA_BITS[0] && modulusLength <= RSA_BITS[1] : namedCurve === 'prime256v1');
  if (!fits) throw Error('Not a key of this kind.');
  return key;
}
