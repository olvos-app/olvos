// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Logos: valid keys only, raster images only, cached (also when missing), and never fetched when off.
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { instrumentLogo } from '../../../server/connectors/etoro/details.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createLogos, logoSources, normalTicker } from '../../../server/markets/logos.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';
import { flush, until } from '../../lib/until.mjs';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(400, 1)]);
const SVG = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script>${' '.repeat(300)}</svg>`);

test('logo keys are validated and mapped to their services', () => {
  assert.deepEqual(logoSources('ticker', 'exdi.l'), ['https://financialmodelingprep.com/image-stock/EXDI.L.png']);
  assert.deepEqual(logoSources('crypto', 'BTC'), ['https://assets.coincap.io/assets/icons/btc@2x.png']);
  assert.deepEqual(logoSources('domain', 'https://www.interactivebrokers.com/en/home.php'), [
    'https://interactivebrokers.com/apple-touch-icon.png',
    'https://www.interactivebrokers.com/apple-touch-icon.png',
    'https://icons.duckduckgo.com/ip3/interactivebrokers.com.ico',
    'https://interactivebrokers.com/favicon.ico',
  ]);
  assert.deepEqual(logoSources('security', 'EXMP', { isin: 'IE00B0000014', exchange: 'LSEETF' }), [
    'https://assets.parqet.com/logos/isin/IE00B0000014?format=png',
    'https://financialmodelingprep.com/image-stock/EXMP.L.png',
  ]);
  assert.deepEqual(logoSources('security', 'EXWD').slice(0, 2), [
    'https://financialmodelingprep.com/image-stock/EXWD.png',
  ]);
  assert.deepEqual(logoSources('url', 'https://enablebanking.com/brands/FI/ExampleBank/'), [
    'https://enablebanking.com/brands/FI/ExampleBank/',
  ]);
  for (const [type, id] of [
    ['url', 'http://example.com/logo.png'],
    ['url', 'https://127.0.0.1/logo.png'],
    ['url', 'https://user:pw@example.com/logo.png'],
    ['url', 'https://example.com:8443/logo.png'],
    ['url', 'not a url'],
    ['ticker', '../etc/passwd'],
    ['ticker', 'A'.repeat(30)],
    ['domain', 'localhost'],
    ['domain', '127.0.0.1'],
    ['crypto', 'b t c'],
    ['other', 'x'],
  ]) {
    assert.equal(logoSources(type, id), null, `${type}:${id}`);
  }
});

test('logos are cached, missing ones too, SVG is refused, and nothing is fetched when off', async () => {
  await withStore(async store => {
    const calls = [];
    const bodies = { AAPL: PNG, EVIL: SVG };
    const fetchImpl = async url => {
      calls.push(url);
      const symbol = url.match(/image-stock\/(.+)\.png/)?.[1];
      return bodies[symbol] ? new Response(bodies[symbol]) : new Response('', { status: 404 });
    };
    let on = true;
    const logos = createLogos(store, { enabled: () => on, fetchImpl });
    const apple = await logos.get('ticker', 'AAPL');
    assert.equal(apple.type, 'image/png');
    await logos.get('ticker', 'aapl');
    assert.equal(calls.length, 1, 'cached');
    assert.equal(await logos.get('ticker', 'EVIL'), null, 'SVG refused');
    assert.equal(await logos.get('ticker', 'NONE'), null);
    const before = calls.length;
    assert.equal(await logos.get('ticker', 'NONE'), null);
    assert.equal(calls.length, before, 'missing logos are remembered');
    on = false;
    assert.equal(await logos.get('ticker', 'MSFT'), null);
    assert.equal(calls.length, before, 'off means no network');
    const flaky = createLogos(store, { fetchImpl: async () => new Response('', { status: 429 }) });
    assert.equal(await flaky.get('ticker', 'NFLX'), null);
    assert.equal(store.logos.get('v5:ticker:nflx'), null, 'nothing remembered after a temporary failure');
    // Nor is it tried on every page: after a failure the service is left alone for ten minutes, then asked again.
    let time = Date.parse('2026-11-02T12:00:00Z');
    let asked = 0;
    let answer = () => new Response('', { status: 429 });
    const paced = createLogos(store, {
      now: () => time,
      fetchImpl: async () => {
        asked++;
        return answer();
      },
    });
    assert.equal(await paced.get('ticker', 'TSLA'), null);
    const once = asked;
    assert.equal(await paced.get('ticker', 'TSLA'), null);
    assert.equal(asked, once, 'left alone meanwhile');
    time += 11 * 60_000;
    answer = () => new Response(PNG);
    assert.equal((await paced.get('ticker', 'TSLA')).type, 'image/png');
    // Kept past its month, a logo still shows at once while it is fetched again behind the request.
    time += 31 * 86_400_000;
    const before429 = asked;
    answer = () => new Response('', { status: 429 });
    assert.equal((await paced.get('ticker', 'TSLA')).type, 'image/png');
    await until(() => asked > before429, 'asked again behind it');
    assert.equal((await paced.get('ticker', 'TSLA')).type, 'image/png', 'and a failure costs nothing kept');
    assert.equal((await logos.get('ticker', 'AAPL')).type, 'image/png', 'already cached logos still show');
  });
});

// Missing identity must not be replaced by a plausible-looking logo from another listing.
test('ISIN-only holdings resolve and unknown exchanges never trigger listing guesses', () => {
  assert.deepEqual(logoSources('security', '', { isin: 'IE00B0000014' }), [
    'https://assets.parqet.com/logos/isin/IE00B0000014?format=png',
  ]);
  assert.deepEqual(logoSources('security', 'ABC'), ['https://financialmodelingprep.com/image-stock/ABC.png']);
  const plain = 'https://financialmodelingprep.com/image-stock/ABC.png';
  assert.deepEqual(logoSources('security', 'ABC', { exchange: 'UNKNOWN' }), [plain]);
  assert.deepEqual(logoSources('security', 'ABC', { exchange: 'UNKNOWN', isin: 'IE00B0000014' }), [
    'https://assets.parqet.com/logos/isin/IE00B0000014?format=png',
    plain,
  ]);
  assert.deepEqual(logoSources('ticker', 'BRK-B'), ['https://financialmodelingprep.com/image-stock/BRK-B.png']);
});

test('broker tickers are put in the form logo services use, so eToro holdings get their logos', async () => {
  assert.deepEqual(
    ['TSM.RTH', 'CVX.US', 'AMZN.24-7', 'ASML.NV', 'UBSG.ZU', '01211.HK', 'NDA_SE.ST', 'EXDI.L', 'AAPL'].map(
      normalTicker,
    ),
    ['TSM', 'CVX', 'AMZN', 'ASML.AS', 'UBSG.SW', '1211.HK', 'NDA-SE.ST', 'EXDI.L', 'AAPL'],
  );
  assert.deepEqual(logoSources('security', 'TSM.RTH'), ['https://financialmodelingprep.com/image-stock/TSM.png']);
  assert.deepEqual(logoSources('security', 'ASML.NV'), ['https://financialmodelingprep.com/image-stock/ASML.AS.png']);
});

test('a security’s logo: the broker’s own image first, then the ISIN, then the catalogue listing for that exact ISIN', async () => {
  assert.equal(
    instrumentLogo([
      { uri: 'https://cdn.example.com/a-50.png', width: 50 },
      { uri: 'https://cdn.example.com/a-150.png', width: 150 },
      { uri: 'http://cdn.example.com/insecure.png', width: 150 },
    ]),
    'https://cdn.example.com/a-150.png',
  );
  assert.equal(instrumentLogo(undefined), null);

  await withStore(async store => {
    const calls = [];
    const fetchImpl = async url => {
      calls.push(url);
      return url.endsWith('/broker-exmpl.png') || url.endsWith('/EXON.DE.png')
        ? new Response(PNG)
        : new Response('', { status: 404 });
    };
    store.sources.put({ id: 'c1', providerId: 'etoro', label: 'Broker', status: 'ready' }, {});
    store.sources.putDetails('c1', {
      positions: [
        { symbol: 'EXMPL.RTH', logo: 'https://cdn.example.com/broker-exmpl.png' },
        // A coin's image, which must never stand for a share with the same ticker.
        { symbol: 'EXCN', assetClass: 'Crypto', logo: 'https://cdn.example.com/broker-coin.png' },
      ],
      trades: [],
      balances: [],
    });
    const logos = createLogos(store, { fetchImpl });
    assert.equal((await logos.get('security', 'EXMPL.RTH')).type, 'image/png');
    assert.deepEqual(
      calls,
      ['https://cdn.example.com/broker-exmpl.png'],
      'no ticker guessed when the broker has the logo',
    );

    calls.length = 0;
    await logos.get('security', 'EXCN');
    assert.ok(!calls.includes('https://cdn.example.com/broker-coin.png'), 'a coin’s image is not a share’s logo');

    // No broker image and no logo by ISIN: the catalogue's listing for that exact ISIN is tried before the bare ticker.
    store.catalogue.seed(
      [{ symbol: 'EXON.DE', name: 'Example ETF', kind: 'ETF', exchange: 'XETRA', isin: 'LU0000000009' }],
      1,
    );
    calls.length = 0;
    assert.equal((await logos.get('security', 'EXON', { isin: 'LU0000000009' })).type, 'image/png');
    assert.deepEqual(calls, [
      'https://assets.parqet.com/logos/isin/LU0000000009?format=png',
      'https://financialmodelingprep.com/image-stock/EXON.DE.png',
    ]);
  });
});

test('a site’s icon is never asked of this machine or its network, directly or by a redirect', async () => {
  await withStore(async store => {
    const calls = [];
    // Synthetic names: one resolves to a private address, one is public but redirects inward, one is public throughout.
    const addresses = {
      'inside.example.com': '192.168.1.10',
      'turns.example.com': '93.184.216.34',
      'fine.example.com': '93.184.216.34',
    };
    const logos = createLogos(store, {
      addressesOf: async host => (addresses[host] ? [{ address: addresses[host] }] : []),
      fetchImpl: async url => {
        calls.push(url);
        const host = new URL(url).hostname;
        if (host === 'turns.example.com') {
          return new Response('', { status: 302, headers: { location: 'https://inside.example.com/secret.png' } });
        }
        if (host === 'fine.example.com') return new Response(PNG);
        return new Response('', { status: 404 });
      },
    });
    assert.equal(await logos.get('domain', 'inside.example.com'), null);
    assert.equal(await logos.get('domain', 'turns.example.com'), null);
    assert.ok(
      !calls.some(url => new URL(url).hostname === 'inside.example.com'),
      'never asked, not even after a redirect',
    );
    assert.equal(await logos.get('domain', 'nas.local'), null);
    assert.equal((await logos.get('domain', 'fine.example.com')).type, 'image/png');
  });
});

test('a logo is fetched from the address that was checked, never by asking for the name again', async () => {
  const real = { lookup: dns.lookup, fetch: globalThis.fetch };
  const asked = [];
  let fetched = 0;
  // Public when it is checked, this machine when the connection is made.
  dns.lookup = async host => {
    asked.push(host);
    return [{ address: asked.length === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
  };
  globalThis.fetch = async () => {
    fetched++;
    return new Response(PNG);
  };
  syncBuiltinESMExports();
  try {
    // Its own copy of the module, so the server's own fetch is made with the stand-ins above.
    const guarded = await import('../../../server/markets/logos.mjs?guarded');
    await withStore(async store => {
      assert.equal(await guarded.createLogos(store).get('domain', 'turns.example.com'), null);
    });
    assert.ok(asked.length >= 2, 'the connection does its own check');
    assert.equal(fetched, 0, 'and nothing goes out unguarded');
  } finally {
    dns.lookup = real.lookup;
    globalThis.fetch = real.fetch;
    syncBuiltinESMExports();
  }
});

test('a long list of new logos is looked up a few at a time, each once, and stops when turned off', async () => {
  await withStore(async store => {
    let on = true;
    let open = 0;
    let most = 0;
    const calls = [];
    const held = [];
    const logos = createLogos(store, {
      enabled: () => on,
      fetchImpl: async url => {
        calls.push(url);
        most = Math.max(most, ++open);
        await new Promise(resolve => held.push(resolve));
        open--;
        return new Response(PNG);
      },
    });
    const answer = async () => {
      for (const release of held.splice(0)) release();
      await flush();
    };
    const symbols = Array.from({ length: 40 }, (_, i) => `SYN${i}`);
    // Every one asked for twice, as two lists on a page would.
    const all = Promise.all([...symbols, ...symbols].map(symbol => logos.get('ticker', symbol)));
    await flush();
    assert.equal(open, 6);
    while (held.length) await answer();
    assert.ok((await all).every(logo => logo?.type === 'image/png'));
    assert.equal(most, 6, 'never more than six at once');
    assert.equal(calls.length, 40, 'each asked once');
    // Turned off while some still wait: those are never asked, nor remembered as having no logo.
    const more = Promise.all(Array.from({ length: 10 }, (_, i) => logos.get('ticker', `LATE${i}`)));
    await flush();
    on = false;
    while (held.length) await answer();
    assert.equal((await more).filter(Boolean).length, 6);
    assert.equal(calls.length, 46);
    assert.equal(store.logos.get('v5:ticker:late9'), null);
    on = true;
    const late = logos.get('ticker', 'LATE9');
    await flush();
    await answer();
    assert.equal((await late).type, 'image/png', 'the line moves again');
  });
});

test('a service that doesn’t answer holds other logos up for one try, not for a logo’s whole list', async () => {
  await withStore(async store => {
    const held = [];
    const calls = [];
    const logos = createLogos(store, {
      fetchImpl: async url => {
        calls.push(url);
        if (url.includes('GOOD')) return new Response(PNG);
        await new Promise(resolve => held.push(resolve));
        return new Response('', { status: 503 });
      },
    });
    // Six securities, each with several places to look, all stuck on their first.
    const isins = ['US0378331005', 'US5949181045', 'US0231351067', 'US02079K3059', 'US67066G1040', 'US30303M1027'];
    const places = logoSources('security', 'SYN0', { isin: isins[0] }).length;
    assert.ok(places > 1);
    const stuck = Promise.all(isins.map((isin, i) => logos.get('security', `SYN${i}`, { isin })));
    await flush();
    const good = logos.get('ticker', 'GOOD');
    await flush();
    assert.equal(calls.length, 6);
    // One round of tries ends: the waiting logo is next in line.
    for (const release of held.splice(0)) release();
    assert.equal((await good).type, 'image/png');
    while (held.length) {
      for (const release of held.splice(0)) release();
      await flush();
    }
    assert.deepEqual([...new Set(await stuck)], [null]);
  });
});

test('the picture of an investor you copy is served; an address no source gave is never fetched', async () => {
  await withStore(async store => {
    const picture = 'https://images.example.com/avatars/150x150/a.png';
    const split = 'https://images.example.com/avatars/150x150/b.png';
    const stranger = 'https://images.example.com/avatars/150x150/c.png';
    const bank = 'https://images.example.com/bank.png';
    // Every one is kept already, so an answer says only whether the address may be asked for.
    for (const url of [picture, split, stranger, bank]) {
      store.logos.put(`v5:url:${url}`, { type: 'image/png', bytes: PNG, fetchedAt: Date.now() });
    }
    const call = client(createHandler(store));
    const ask = async id =>
      (await call(`/api/logo?type=url&id=${encodeURIComponent(id)}`, { host: '127.0.0.1:5173' })).status;
    assert.equal(await ask(picture), 404, 'before any source gives it');

    const account = {
      id: 'copied',
      name: 'Copied',
      institution: 'Example Broker',
      kind: 'Investments',
      currency: 'USD',
      amount: '100.00',
      asOf: '2026-03-01',
      fx: '1',
      fxDate: '2026-03-01',
      logo: bank,
      owners: { admin: 100 },
      source: { providerId: 'etoro', connectionId: 'c1', externalAccountId: 'x1', asOf: '2026-03-01T00:00:00.000Z' },
    };
    store.save({ ...emptyWorkspace(), accounts: [account] });
    store.sources.put({ id: 'c1', providerId: 'etoro', label: 'Broker', status: 'ready' }, {});
    store.sources.putDetails('c1', {
      positions: [],
      copies: [{ name: 'Sample investor', avatar: picture }, { name: 'No picture' }, null],
      accounts: [{ accountExternalId: 'x1', copies: [{ name: 'Other investor', avatar: split }] }],
    });
    assert.deepEqual([await ask(picture), await ask(split), await ask(bank)], [200, 200, 200]);
    assert.deepEqual([await ask(stranger), await ask(''), await ask('undefined')], [404, 404, 404]);

    // Someone else in the household learns nothing about who the admin copies.
    const logos = createLogos(store, { fetchImpl: () => assert.fail('nothing is fetched to decide') });
    const as = (viewer, id) => asViewer(viewer, () => logos.given(id));
    assert.equal(as({ id: 'admin', role: 'admin', mode: 'household' }, picture), true);
    assert.equal(as({ id: 'm1', role: 'member', mode: 'me' }, picture), false);
    assert.equal(as({ id: 'admin', role: 'admin', mode: 'household' }, picture), true);
  });
});
