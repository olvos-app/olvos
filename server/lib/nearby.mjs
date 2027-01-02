// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whether a connection comes from this machine, and whether an address is on its own network. With no sign-in, that is all Olvos answers, and the host name a request
// gives is no proof of it: anyone can write "localhost".
import { existsSync, readFileSync } from 'node:fs';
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

const inDocker = () => existsSync('/.dockerenv');
const inPodman = () => existsSync('/run/.containerenv');
export const inContainer = () => inDocker() || inPodman();

const readRoutes = () => {
  try {
    return readFileSync('/proc/net/route', 'utf8');
  } catch {
    return '';
  }
};
/** The gateways of this container's networks, from Linux's own table (addresses in hex, lowest byte first). */
const gateways = routes =>
  routes
    .split('\n')
    .slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(([, destination, gateway]) => destination === '00000000' && /^[0-9A-F]{8}$/i.test(gateway ?? ''))
    .map(([, , gateway]) => [...Buffer.from(gateway, 'hex')].reverse().join('.'));

/**
 * Whether a connection is answered with no sign-in. In Docker the computer it runs on arrives through the published
 * port as the network's gateway, and another container as itself, so only the gateway is let in. Podman shows other
 * addresses for its host, so there the published port decides.
 */
export function answeredWithoutSignIn(
  address,
  { interfaces = networkInterfaces, docker = inDocker, podman = inPodman, routes = readRoutes } = {},
) {
  if (fromHere(address, interfaces)) return true;
  if (docker()) return gateways(routes()).includes(plain(address));
  return podman();
}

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
