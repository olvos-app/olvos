// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The rest of Node the server's modules name (files, network, compression, workers), as far as the demo needs it: there
// is one file, package.json, and whatever else is asked for says it isn't available.
/* global APP_VERSION, APP_REPOSITORY */
export function missing() {
  throw Object.assign(Error('This isn’t available in the demo.'), { code: 'ENOENT', status: 400 });
}

const isPackage = path => /package[^/]*\.json$/.test(String(path));
export const existsSync = isPackage;
export const readFileSync = path =>
  isPackage(path) ? JSON.stringify({ version: APP_VERSION, repository: { url: APP_REPOSITORY } }) : missing();
export const mkdirSync = () => {};
export const chmodSync = () => {};
export const readdirSync = () => [];
export const mkdtempSync = missing;
export const renameSync = missing;
export const rmSync = missing;
export const statSync = missing;
export const writeFileSync = missing;

export const resolve = (...parts) => parts.join('/').replace(/\/+/g, '/');
export const extname = path => /\.[^./]+$/.exec(path)?.[0] ?? '';

export const isIP = text => (/^\d+(?:\.\d+){3}$/.test(text) ? 4 : String(text).includes(':') ? 6 : 0);
/** Every address counts as blocked. */
export class BlockList {
  addAddress() {}
  addSubnet() {}
  check() {
    return true;
  }
}
export const lookup = async () => missing();
export const networkInterfaces = () => ({});
export const request = missing;

export const brotliCompressSync = missing;
export const gunzip = missing;
export const gzip = missing;
export const gzipSync = missing;
export const inflateRawSync = missing;
export const constants = {};
export const pipeline = missing;
export const promisify = () => async () => missing();
export class Readable {}

export class Worker {
  constructor() {
    missing();
  }
}

export const parentPort = null;
export const workerData = null;

/** Holds for the call itself, not past an await: enough here, where one person uses the server. */
export class AsyncLocalStorage {
  #current;
  getStore() {
    return this.#current;
  }
  run(value, call) {
    const before = this.#current;
    this.#current = value;
    try {
      return call();
    } finally {
      this.#current = before;
    }
  }
  exit(call) {
    return this.run(undefined, call);
  }
}

class Agent {}
export default Object.assign(() => {}, { Agent, constants, equal() {}, ok() {}, request });
