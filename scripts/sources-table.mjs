// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Writes docs/sources.md from the connectors themselves: what each source provides, how you connect it, and whether
// it has been confirmed with a real account. `--check` fails when the page is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { format, resolveConfig } from 'prettier';

import { connectors } from '../server/connectors/index.mjs';

const OUT = new URL('../docs/sources.md', import.meta.url);
const KINDS = [
  ['broker', 'Brokers'],
  ['bank', 'Banks'],
  ['aggregator', 'Banks and brokers through a service'],
  ['crypto', 'Crypto'],
  ['card', 'Cards'],
  ['file', 'Files'],
];
const WHAT = {
  balances: 'balances',
  transactions: 'transactions',
  positions: 'holdings',
  trades: 'closed trades',
  activity: 'activity (trades, income, fees, transfers)',
  history: 'value history',
};
const HOW = {
  'api-keys': 'keys you create',
  redirect: 'sign in at the provider',
  public: 'a public address',
  none: 'a file you import',
};
/** The one source with nobody on the other end. */
const BY_HAND = 'you type it in, or import a list';
const cell = text => String(text).replaceAll('|', '\\|');

function page() {
  const lines = [
    '# Sources',
    '',
    'Check what your source can provide. Every source only reads: none can move money or trade. **Beta** sources are',
    'built from the provider’s documentation and tested with sample data; reports from real accounts move them to stable.',
    '',
  ];
  for (const [category, title] of KINDS) {
    const rows = [...connectors.values()]
      .map(connector => connector.manifest)
      .filter(manifest => manifest.category === category)
      .sort((left, right) => left.name.localeCompare(right.name));
    if (!rows.length) continue;
    lines.push(
      `## ${title}`,
      '',
      '| Source | Status | Where | Provides | Connect with |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const m of rows) {
      const how =
        m.id === 'manual'
          ? BY_HAND
          : [HOW[m.auth.type], ...(m.importers.length && m.auth.type !== 'none' ? ['or a file'] : [])].join(', ');
      const renew = m.auth.consentDays ? `; renewed every ${m.auth.consentDays} days` : '';
      lines.push(
        `| ${[
          cell(m.name),
          m.status === 'stable' ? 'Stable' : 'Beta',
          cell(m.regions.join(', ')),
          m.provides.map(p => WHAT[p]).join(', '),
          `${how}${renew}`,
        ].join(' | ')} |`,
      );
    }
    lines.push('');
  }
  lines.push(
    '---',
    '',
    'For contributors: this page is written from the connectors themselves. `npm run sources` rewrites it.',
    '',
  );
  return `${lines.join('\n')}`;
}

// Written as the formatter would leave it, so the check and the formatter agree.
const text = await format(page(), {
  ...(await resolveConfig(fileURLToPath(OUT))),
  filepath: fileURLToPath(OUT),
});
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    // Missing: out of date.
  }
  if (current !== text) {
    console.error('docs/sources.md is out of date: run npm run sources.');
    process.exit(1);
  }
  console.log(`Sources page is up to date (${connectors.size} sources).`);
} else {
  writeFileSync(OUT, text);
  console.log(`Wrote docs/sources.md (${connectors.size} sources).`);
}
