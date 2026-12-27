// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Helpers for public-address wallet sources: parsing address lists and stable account identifiers.
import { ConnectorError } from '../sdk.mjs';
import { sha } from './crypto.mjs';

/** Split a textarea of addresses (newline, comma or space separated), validate, de-duplicate. */
export function addressList(input, pattern, label) {
  const list = [
    ...new Set(
      String(input ?? '')
        .split(/[\s,]+/)
        .map(a => a.trim())
        .filter(Boolean),
    ),
  ];
  if (!list.length) throw new ConnectorError('credentials', `Enter at least one ${label} address.`);
  if (list.length > 50) throw new ConnectorError('credentials', 'Enter at most 50 addresses per source.');
  const bad = list.find(a => !pattern.test(a));
  if (bad) throw new ConnectorError('credentials', `“${bad.slice(0, 16)}…” is not a valid ${label} address.`);
  return list;
}

const idOf = addresses => sha('sha256', [...addresses].sort().join(',')).slice(0, 16);
/** Account identity that does not reveal the addresses themselves. */
export const walletId = credentials => credentials.walletId ?? idOf(credentials.addresses);

/** The same wallet with an address added or left out stays the account it was. */
export const sameWallet = (credentials, before) =>
  before.addresses?.some(a => credentials.addresses.includes(a))
    ? { ...credentials, walletId: walletId(before) }
    : credentials;
