// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAssistant } from '../../server/assistant/assistant.mjs';
import { loadConfig } from '../../server/config.mjs';
import { createHandler } from '../../server/http/handler.mjs';
import { createFX } from '../../server/markets/fx.mjs';
import { createLive } from '../../server/markets/live.mjs';
import { createMarkets } from '../../server/markets/markets.mjs';
import { createPriceHistory } from '../../server/markets/pricehistory.mjs';
import { createPrices } from '../../server/markets/prices.mjs';
import { createTreasuries } from '../../server/markets/treasuries.mjs';
import { createMarketYears } from '../../server/planning/marketyears.mjs';
import { createSources } from '../../server/sources/sources.mjs';
import { createStore } from '../../server/storage/store.mjs';
import { marketFetch, marketWorkbook } from '../fixtures/marketyears.mjs';
import { syntheticFetch, syntheticPriceFeedText, SyntheticTickerFeed } from '../fixtures/providers.mjs';

// Nothing here reaches the network: a request no stand-in below answers is refused at once, as an address out of
// reach would be, and named in the server's output. Only this server itself is reached for real.
const loopbackFetch = globalThis.fetch;
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
globalThis.fetch = async (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : String(input));
  if (hostname === '127.0.0.1' || hostname === 'localhost') return loopbackFetch(input, init);
  console.error(`Test server: refused a request to ${hostname}, which no stand-in answers.`);
  throw refused();
};
// In memory where Linux offers it: each test erases everything, which waits on a disk still busy with a CI job's installs.
const base = existsSync('/dev/shm') ? '/dev/shm' : tmpdir();
const directory = mkdtempSync(join(base, 'olvos-browser-source-'));
const store = createStore(directory);
// Test process only: no environment switch or fake-provider route exists in the application.
const fx = createFX(store, { fetchImpl: syntheticFetch });
const prices = createPrices(store, { fetchImpl: syntheticFetch });
// Daily price history (benchmarks, holding charts) from the same synthetic market fixture, as the real server has.
const priceHistory = createPriceHistory(store, { fetchImpl: syntheticFetch, pause: 0 });
const treasuries = createTreasuries(store, { fetchImpl: syntheticFetch });
const sources = createSources(store, {
  fetchImpl: syntheticFetch,
  fx,
  prices,
  treasuries,
  priceHistory,
  feedOptions: { readText: syntheticPriceFeedText },
});
const markets = createMarkets(store, { fetchImpl: syntheticFetch });
// A synthetic OpenAI-compatible model, no AI service called: asks for net worth once, then streams an answer with
// pauses so progress shows, ending with follow-up questions. Asked to suggest, it suggests a rule and a goal; asked to
// answer slowly, it writes a word every quarter second until stopped.
// A question saying "out of reach" finds the model unreachable the first time it's asked, as a stopped local model would.
// Every provider address set up in the tests (a local model, http://10.0.0.5/v1) is answered here, never reached; a
// provider's list of models is not stood in for, so listing finds nothing more, as for an address out of reach.
const unreachedOnce = new Set();
const syntheticModel = async (_url, init) => {
  if (typeof init?.body !== 'string') throw refused();
  const body = JSON.parse(init.body);
  // A receipt photo is read into one invented shop, day and total, as a plain (not streamed) answer.
  if (body.messages.some(m => Array.isArray(m.content) && m.content.some(part => part.type === 'image_url'))) {
    const content = '{"merchant":"Corner Bakery","date":"2026-10-18","total":"7,40","currency":"EUR"}';
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const lastQuestion = body.messages.map(m => m.role).lastIndexOf('user');
  const words = String(body.messages[lastQuestion]?.content ?? '');
  if (/out of reach/i.test(words) && !unreachedOnce.has(words)) {
    unreachedOnce.add(words);
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  }
  const asked = body.messages.slice(lastQuestion).some(m => m.role === 'tool');
  const suggest = /suggest/i.test(String(body.messages[lastQuestion]?.content ?? ''));
  const slowly = /slowly/i.test(String(body.messages[lastQuestion]?.content ?? ''));
  const suggestions = [
    {
      index: 0,
      id: 'call-r',
      type: 'function',
      function: { name: 'propose_rule', arguments: '{"match":"Supermarket","category":"Groceries"}' },
    },
    {
      index: 1,
      id: 'call-g',
      type: 'function',
      function: {
        name: 'propose_goal',
        arguments: '{"name":"Emergency fund","target":6000,"currency":"EUR","date":"2027-12-31"}',
      },
    },
  ];
  const months = /month by month/i.test(String(body.messages[lastQuestion]?.content ?? ''));
  // Asked for one figure, the answer starts with it as a headline figure.
  const headline = /one figure/i.test(String(body.messages[lastQuestion]?.content ?? ''));
  const answer = suggest
    ? 'Two suggestions are waiting for you.'
    : months
      ? [
          '| Month | In | Out | Left |',
          '| --- | ---: | ---: | ---: |',
          '| January | 3200 | 2100 | 1100 |',
          '| February | 3200 | 2600 | 600 |',
        ].join('\n')
      : [
          ...(headline
            ? [
                '```figure',
                '{"label":"Net worth","value":15710.5,"unit":"EUR","period":"20 Oct 2026","change":{"value":-120.25,"vs":"20 Sep 2026"}}',
                '```',
                '',
              ]
            : []),
          'Your **net worth** comes from these accounts:',
          '',
          '| Account | Value |',
          '| --- | --- |',
          '| Everyday | 1 |',
          '',
          '```chart',
          '{"type":"share","title":"Where it sits","unit":"EUR","labels":["Everyday","Travel card"],"series":[{"name":"Value","values":[12450,3260.5]}]}',
          '```',
          '',
          '```followups',
          '- Which account grew the most?',
          '- How does this compare with last year?',
          '```',
        ].join('\n');
  const deltas = slowly
    ? Array.from({ length: 200 }, (_, i) => ({ content: `word${i} ` }))
    : asked
      ? answer.split(/(?<=\n)|(?<= )/).map(content => ({ content }))
      : suggest
        ? [{ tool_calls: suggestions }]
        : [
            {
              tool_calls: [
                { index: 0, id: 'call-1', type: 'function', function: { name: 'net_worth', arguments: '{}' } },
              ],
            },
          ];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // As a real connection does: a stopped request ends at once and gets no more words.
      init.signal?.addEventListener('abort', () => controller.error(init.signal.reason), { once: true });
      // The tool's turn and the first words come after a pause long enough to see progress; the rest follows quickly.
      for (const [i, delta] of deltas.entries()) {
        await new Promise(resolve => setTimeout(resolve, slowly ? 250 : asked && i > 0 ? 60 : 800));
        if (init.signal?.aborted) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
};
const handler = createHandler(store, null, sources, fx, loadConfig({ PORT: '5174', OLVOS_LOGOS: 'off' }), {
  markets,
  live: createLive({ WebSocketImpl: SyntheticTickerFeed }),
  assistant: createAssistant(store, { fetchImpl: syntheticModel }),
  // Past markets from a synthetic workbook: some bad years among good ones, so starts differ.
  marketYears: createMarketYears(store, {
    fetchImpl: marketFetch(
      marketWorkbook({
        years: 125,
        stockReturn: year => (year % 11 === 0 ? -0.3 : year % 7 === 0 ? -0.1 : 0.09),
        bondReturn: year => (year % 13 === 0 ? -0.05 : 0.02),
      }),
    ),
  }),
});
// Test-only: a bank balance saved for a reference day, for a test account that names this connection, so the
// statement comparison is read end to end. Earlier tests may replace the store, so it is put when a test asks.
const savedStatementDay = {
  id: 'synthetic-statement-day',
  connectionId: 'synthetic-statement-bank',
  accountId: 'statement-bank',
  amount: '118.30',
  currency: 'EUR',
  asOf: '2026-10-20T00:00:00.000Z',
  importedAt: '2026-10-20T18:00:00.000Z',
};
const server = http.createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/test/statement-day') {
    store.sources.putValuation(savedStatementDay);
    response.writeHead(204).end();
    return;
  }
  return handler(request, response);
});
server.listen(5174, '127.0.0.1');
function stop() {
  // Live price streams stay open by design: end them, or closing the server waits forever.
  setTimeout(() => server.closeAllConnections(), 1000).unref();
  server.close(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
    process.exit(0);
  });
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
