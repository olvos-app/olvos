// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Loaded before every unit test: a request that reaches past this machine fails loudly instead of quietly fetching.
// Stand-in servers on the loopback address still answer; a test that needs outside answers brings its own fake fetch.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input?.url ?? input));
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return real(input, init);
  throw Error(`No network in tests: ${url.origin}${url.pathname}`);
};
