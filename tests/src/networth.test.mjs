// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The page's own totals and net worth line (src/lib/model.ts, portfolio.ts): what isn't known is never an older or
// smaller figure.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';

const LIB = new URL('../../src/lib/', import.meta.url);
let dir;
let model;
let portfolio;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'olvos-networth-'));
  await writeFile(join(dir, 'i18n.mjs'), 'export const i18n = { t: key => key };');
  const load = async name => {
    const { outputText } = ts.transpileModule(await readFile(new URL(`${name}.ts`, LIB), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    const file = join(dir, `${name}.mjs`);
    await writeFile(
      file,
      outputText
        .replace("import '../i18n/text/chart';", '')
        .replace("'../i18n'", "'./i18n.mjs'")
        .replace(/'(\.\.\/\.\.\/shared\/[^']+|\.\/numbers\.mjs)'/g, (_, path) => `'${new URL(path, LIB).href}'`),
    );
    return import(pathToFileURL(file).href);
  };
  model = await load('model');
  portfolio = await load('portfolio');
});
after(() => rm(dir, { recursive: true, force: true }));

const account = over => ({ id: 'a', name: 'A', kind: 'Investments', currency: 'USD', amount: '100.00', ...over });
const day = n => `2026-12-0${n}`;

for (const estimate of [false, true]) {
  test(`a day whose new balance has no rate isn't drawn at the older one${estimate ? ', estimating or not' : ''}`, () => {
    const series = ['100', '200', '250', '300'].map((total, i) => ({ date: day(i + 1), total }));
    const convert = (amount, from, rates) => (rates?.[from] ? Number(amount) * Number(rates[from]) : null);
    const line = model.netWorthSeries(
      { accounts: [account({ amount: '300.00', asOf: day(4) })], transactions: [] },
      { a: { series } },
      convert,
      { [day(1)]: { USD: '1' }, [day(4)]: { USD: '1' } },
      2,
      false,
      { estimate },
    );
    assert.deepEqual(
      line.map(p => [p.date, p.value]),
      [
        [day(1), 100],
        [day(4), 300],
      ],
    );
  });
}

test('a share of the portfolio needs every investment account’s balance', () => {
  const total = (...accounts) => portfolio.portfolioTotal(model.totals({ accounts, transactions: [] }, convertUsd));
  const convertUsd = (amount, from) => (from === 'USD' ? Number(amount) : null);
  const unread = { id: 'b', amount: '0.00', balanceUnknown: true };
  assert.equal(total(account()), 100);
  assert.equal(total(account(), account(unread)), null);
  assert.equal(total(account(), account({ ...unread, kind: 'Crypto' })), null);
  assert.equal(total(account(), account({ ...unread, kind: 'Cash' })), 100, 'cash is no part of it');
  assert.equal(total(account(), account({ id: 'b', amount: '0.00', currency: 'XXX' })), 100, 'empty in any currency');
});
