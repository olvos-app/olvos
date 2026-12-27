// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whose wrong tries count together: one key per address, and one per /64 for IPv6, which one person holds.

/** The key of a client's address: 2001:db8::1 and 2001:db8::2 share one; an IPv4 address stands for itself. */
export function addressKey(address) {
  const text = String(address).replace(/^::ffff:/i, '');
  if (!text.includes(':')) return text;
  const [head, tail = ''] = text.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = text.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  return groups
    .slice(0, 4)
    .map(group => group.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':');
}
