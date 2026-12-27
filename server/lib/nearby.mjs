// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whether a connection comes from this machine, and whether an address is on its own network. With no sign-in, that is all Olvos answers, and the host name a request
// gives is no proof of it: anyone can write "localhost".
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

const plain = address =>
  String(address ?? '')
    .replace(/^::ffff:/i, '')
    .split('%')[0];

/** Loopback, or one of this machine's own addresses. */
export function fromHere(address, interfaces = networkInterfaces) {
  const from = plain(address);
  if (/^127\./.test(from) || from === '::1') return true;
  return Object.values(interfaces()).some(list => (list ?? []).some(own => from && plain(own.address) === from));
}

/**
 * In a container a connection's address says nothing reliable: Docker, Docker Desktop and Podman each show another one
 * for the computer they run on. There the published port decides who gets in.
 */
export const inContainer = () => existsSync('/.dockerenv') || existsSync('/run/.containerenv');

/** This machine or a private network, by its numbers: a name that only starts like one (10.example.com) isn't. */
export function onOwnNetwork(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost') return true;
  const family = isIP(host);
  if (family === 6) return host === '::1' || /^(f[cd]|fe[89ab])/.test(host);
  if (family !== 4) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
