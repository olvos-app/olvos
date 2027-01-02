// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Addresses the server may reach on a person's word (a price link, a logo, an address typed into a source). A server
// only this computer can open (run for development) may let sources reach anything; any other reaches only public
// addresses, so an address typed in can't be used to look around the network the server sits in.
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { pipeline, Readable } from 'node:stream';
import zlib from 'node:zlib';

import { ConnectorError } from '../connectors/sdk.mjs';
import { UA } from '../operations/useragent.mjs';

const BLOCKED = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['192.88.99.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
]) {
  BLOCKED.addSubnet(address, prefix, 'ipv4');
}
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
]) {
  BLOCKED.addSubnet(address, prefix, 'ipv6');
}
// Well-known NAT64 (an IPv6-only host reaching IPv4 services): judged by the IPv4 address inside.
const NAT64 = new BlockList();
NAT64.addSubnet('64:ff9b::', 96, 'ipv6');

/** The IPv4 address in an IPv6 address's last 32 bits. */
function lastV4(address) {
  const bytes = new URL(`http://[${address.split('%')[0]}]/`).hostname.slice(1, -1);
  const groups = bytes.split(':');
  const tail = groups.at(-1).includes('.')
    ? groups.at(-1)
    : (() => {
        const [high, low] = groups.slice(-2).map(part => parseInt(part || '0', 16));
        return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
      })();
  return tail;
}

/** Whether an IP address is a public one: not this machine, a private, shared, documentation or special network. */
export function publicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !BLOCKED.check(address, 'ipv4');
  if (family !== 6) return false;
  if (NAT64.check(address, 'ipv6')) return publicAddress(lastV4(address));
  return GLOBAL_V6.check(address, 'ipv6') && !BLOCKED.check(address, 'ipv6');
}

const REFUSED =
  'That address is on this machine or a private network. Olvos reaches those only when it runs for this computer alone.';

/** A lookup for one connection: every address it would use is checked, and the connection uses exactly those. */
function checkedLookup(lookup, isPublic) {
  return (hostname, options, callback) => {
    const all = Boolean(options?.all);
    lookup(hostname, { family: options?.family ?? 0, all: true, order: 'verbatim' }).then(
      entries => {
        let refused;
        try {
          refused = !entries.length || !entries.every(entry => isPublic(entry.address));
        } catch (error) {
          callback(error);
          return;
        }
        if (refused) callback(new ConnectorError('credentials', REFUSED));
        else if (all) callback(null, entries);
        else callback(null, entries[0].address, entries[0].family);
      },
      error => callback(error),
    );
  };
}

/** The request body as bytes and the type it implies, as fetch would send it. */
function bodyOf(body) {
  if (body === undefined || body === null) return { bytes: null };
  if (typeof body === 'string') return { bytes: Buffer.from(body), type: 'text/plain;charset=UTF-8' };
  if (body instanceof URLSearchParams) {
    return { bytes: Buffer.from(body.toString()), type: 'application/x-www-form-urlencoded;charset=UTF-8' };
  }
  if (body instanceof ArrayBuffer) return { bytes: Buffer.from(body) };
  if (ArrayBuffer.isView(body)) return { bytes: Buffer.from(body.buffer, body.byteOffset, body.byteLength) };
  throw new TypeError('Unsupported request body');
}

/** The response body, decoded as fetch would. */
function decoded(response, encoding) {
  const steps = String(encoding ?? '')
    .toLowerCase()
    .split(',')
    .map(step => step.trim())
    .filter(step => step && step !== 'identity')
    .reverse();
  if (steps.length > 3) throw new TypeError('Too many content encodings');
  const decoders = steps.map(step => {
    if (step === 'gzip' || step === 'x-gzip') return zlib.createGunzip();
    if (step === 'deflate') return zlib.createInflate();
    if (step === 'br') return zlib.createBrotliDecompress();
    throw new TypeError(`Unsupported content encoding: ${step}`);
  });
  if (!decoders.length) return response;
  // A failing stage destroys every stage, so the connection is let go.
  return pipeline(response, ...decoders, () => {});
}

const NO_BODY = new Set([101, 103, 204, 205, 304]);
// Its own pools: a connection kept here was opened to a checked address, and none opened elsewhere is reused.
const AGENTS = { 'http:': new http.Agent({ keepAlive: true }), 'https:': new https.Agent({ keepAlive: true }) };

/**
 * A fetch that reaches only public addresses: the connection goes to the address checked, and redirects are never
 * followed. `allowLocal` gives `fetchImpl` itself.
 */
export function publicFetch(fetchImpl, { allowLocal = false, lookup = dnsLookup, isPublic = publicAddress } = {}) {
  if (allowLocal) return fetchImpl;
  const resolve = checkedLookup(lookup, isPublic);
  return (input, options = {}) =>
    new Promise((done, failed) => {
      const url = new URL(String(input));
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new TypeError('Unsupported URL');
      }
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (host === 'localhost' || host.endsWith('.localhost') || (isIP(host) && !isPublic(host))) {
        throw new ConnectorError('credentials', REFUSED);
      }
      const headers = {};
      new Headers(options.headers ?? {}).forEach((value, key) => {
        headers[key] = value;
      });
      const { bytes, type } = bodyOf(options.body);
      headers['user-agent'] ??= UA;
      headers.accept ??= '*/*';
      headers['accept-encoding'] ??= 'gzip, deflate, br';
      if (type) headers['content-type'] ??= type;
      if (bytes) headers['content-length'] = String(bytes.length);
      const request = (url.protocol === 'https:' ? https : http).request(
        url,
        {
          agent: AGENTS[url.protocol],
          method: options.method ?? 'GET',
          headers,
          lookup: resolve,
          signal: options.signal ?? undefined,
        },
        response => {
          try {
            const status = response.statusCode ?? 0;
            if (status >= 300 && status < 400 && options.redirect === 'error') throw new TypeError('Redirect refused');
            const replyHeaders = new Headers();
            for (const [key, value] of Object.entries(response.headers)) {
              for (const one of [value].flat()) if (one !== undefined) replyHeaders.append(key, one);
            }
            let stream = null;
            if (NO_BODY.has(status) || (options.method ?? 'GET').toUpperCase() === 'HEAD') {
              response.resume();
            } else {
              const encoding = response.headers['content-encoding'];
              if (encoding) {
                replyHeaders.delete('content-encoding');
                replyHeaders.delete('content-length');
              }
              stream = Readable.toWeb(decoded(response, encoding));
            }
            done(new Response(stream, { status, statusText: response.statusMessage ?? '', headers: replyHeaders }));
          } catch (error) {
            response.destroy();
            failed(error);
          }
        },
      );
      request.on('error', failed);
      request.end(bytes ?? undefined);
    });
}
