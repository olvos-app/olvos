// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The scan that keeps secrets and personal files out of commits, and passwords read from files.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { scan } from '../../scripts/check-secrets.mjs';
import { loadConfig } from '../../server/config.mjs';

const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const files = {
  '.env': 'OLVOS_PASSWORD=x',
  '.env.example': '# OLVOS_PASSWORD=change-me',
  'keys/app.pem': pem,
  'data/olvos.sqlite': '',
  'olvos-backup-2026-10-29.json': '{}',
  'statement.xlsx': '',
  'public/sample-transactions.csv': 'date,description',
  'server/leak.mjs': `const key = \`${pem}\`;`,
  'server/token.mjs': `const token = 'ghp_${'a'.repeat(36)}';`,
  'server/config.mjs': "const apiKey = 'abcdef1234567890'; // secret-scan: allow",
  'server/placeholder.mjs': "placeholder: '-----BEGIN PRIVATE KEY-----'",
  'tests/connectors/x.fixture.mjs': "export const fields = { token: 'synthetic-token-1234567890' };",
  // Built from parts so this file doesn't trip the scan itself.
  'tests/base64.fixture.mjs': `export const fields = { apiKey${': '}'${Buffer.from('synthetic-api-key').toString('base64')}' };`,
  'tests/pasted.test.mjs': `const apiKey${' = '}'abcdef1234567890xyz';`,
  'tests/quoted.test.mjs': `const fields = { "token"${': '}"abcdef1234567890xyz" };`,
  'tests/template.test.mjs': `const token${' = '}\`abcdef1234567890xyz\`;`,
  'server/generated.mjs': `const secret${' = '}\`olvos_${'$'}{randomBytes(32).toString('base64url')}\`;`,
  'deploy/generated.sh': `PASSWORD${'='}"${'$'}(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 24)"`,
  'tests/jsdollar.test.mjs': `const password${' = '}"${'$'}{actual-pasted-passphrase-2026}";`,
  'tests/escaped.test.mjs': `const password${' = '}\`\\${'$'}{actual-pasted-passphrase-2026}\`;`,
  'tests/apostrophe.test.mjs': `const password${' = '}'don\\'t-share-this-real-passphrase';`,
  'src/i18n/en/words.json': `{ "password"${': '}"Backup password", "token"${': '}"ghp_${'e'.repeat(36)}" }`,
  'tests/literal.test.mjs': `const password${' = '}'real-password-${'$'}{2026}';`,
  'tests/prefixed.test.mjs': `const apiKey${' = '}\`abcdef1234567890xyz${'$'}{suffix}\`;`,
  'tests/phrase.test.mjs': `const password${' = '}"correct horse battery staple";`,
  'tests/browser/token.spec.ts': `const t = 'ghp_${'b'.repeat(36)}';`,
  'server/twice.mjs': `const a = 'ghp_${'c'.repeat(36)}'; // secret-scan: allow\nconst b = 'ghp_${'d'.repeat(36)}';`,
  'server/named.mjs': `const token${' = '}'synthetic-but-not-in-tests';`,
};

test('secret scan blocks secrets and personal files, and allows reviewed or synthetic ones', () => {
  const problems = scan(Object.keys(files), p => files[p]).join('\n');
  for (const blocked of [
    '.env:',
    'keys/app.pem',
    'data/olvos.sqlite',
    'olvos-backup-2026-10-29.json',
    'statement.xlsx',
    'server/leak.mjs:1: looks like a private key',
    'server/token.mjs:1: looks like a GitHub token',
    'tests/pasted.test.mjs:1: looks like a hard-coded credential',
    'tests/quoted.test.mjs:1: looks like a hard-coded credential',
    'tests/template.test.mjs:1: looks like a hard-coded credential',
    'tests/browser/token.spec.ts:1: looks like a GitHub token',
    'server/twice.mjs:2: looks like a GitHub token',
    'server/named.mjs:1: looks like a hard-coded credential',
    'src/i18n/en/words.json:1: looks like a GitHub token',
    'tests/literal.test.mjs:1: looks like a hard-coded credential',
    'tests/jsdollar.test.mjs:1: looks like a hard-coded credential',
    'tests/escaped.test.mjs:1: looks like a hard-coded credential',
    'tests/apostrophe.test.mjs:1: looks like a hard-coded credential',
    'tests/prefixed.test.mjs:1: looks like a hard-coded credential',
    'tests/phrase.test.mjs:1: looks like a hard-coded credential',
  ]) {
    assert.ok(problems.includes(blocked), `expected to block ${blocked}\n${problems}`);
  }
  for (const allowed of [
    '.env.example',
    'public/sample-transactions.csv',
    'server/config.mjs',
    'server/placeholder.mjs',
    'tests/connectors/x.fixture.mjs',
    'tests/base64.fixture.mjs',
    'server/generated.mjs',
    'deploy/generated.sh',
  ]) {
    assert.ok(!problems.includes(`${allowed}:`), `should allow ${allowed}\n${problems}`);
  }
  assert.ok(
    !problems.includes('src/i18n/en/words.json:1: looks like a hard-coded credential'),
    'language files are text',
  );
  assert.ok(!problems.includes('server/twice.mjs:1:'), 'the reviewed line stays allowed');
});

test('before a commit, what is staged is scanned, not the file on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-staged-'));
  // A hook's own GIT_ variables would point these commands at the real repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: 'pipe' });
  const staged = () =>
    spawnSync(process.execPath, ['scripts/check-secrets.mjs', '--staged'], { cwd: dir, env, encoding: 'utf8' });
  try {
    await mkdir(join(dir, 'scripts'));
    await cp(new URL('../../scripts/check-secrets.mjs', import.meta.url), join(dir, 'scripts/check-secrets.mjs'));
    git('init', '-q');
    await writeFile(join(dir, 'clean.mjs'), 'export const fine = 1;');
    git('add', 'clean.mjs');
    assert.equal(staged().status, 0);

    const name = 'größe.mjs';
    await writeFile(join(dir, name), `const t = 'ghp_${'f'.repeat(36)}';`);
    git('add', name);
    await writeFile(join(dir, name), 'export const fine = 1;');
    assert.match(staged().stderr, /größe\.mjs:1: looks like a GitHub token/, 'cleaned on disk only');
    await rm(join(dir, name));
    assert.equal(staged().status, 1, 'deleted on disk only');
    git('add', name);
    assert.equal(staged().status, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the password can come from a file (Docker/Kubernetes secrets)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-secret-'));
  try {
    await writeFile(join(dir, 'password'), 'correct horse battery staple\n');
    const config = loadConfig({ OLVOS_URL: 'http://nas.local:5173', OLVOS_PASSWORD_FILE: join(dir, 'password') });
    assert.equal(config.password, 'correct horse battery staple');
    assert.throws(() => loadConfig({ OLVOS_PASSWORD_FILE: join(dir, 'missing') }), /could not be read/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
