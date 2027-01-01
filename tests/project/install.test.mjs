// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// deploy/install.sh, run for real against a stand-in for Docker: each way of opening Olvos gets its own compose file
// and settings, running it again keeps the password, and a log never holds one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const SIGNED_IN = `{
  "BackendState": "Running",
  "AuthURL": "",
  "Self": {
    "DNSName": "olvos.made-up.ts.net."
  },
  "CertDomains": [
    "olvos.made-up.ts.net"
  ]
}`;

function machine(t) {
  const home = mkdtempSync(join(tmpdir(), 'olvos-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, 'bin');
  const dir = join(home, 'olvos');
  spawnSync('mkdir', [bin]);
  writeFileSync(join(home, 'status.json'), SIGNED_IN);
  writeFileSync(
    join(bin, 'docker'),
    `#!/bin/sh\necho "$*" >> '${home}/calls'\ncase "$*" in *'status --json'*) cat '${home}/status.json' ;; esac\n`,
  );
  chmodSync(join(bin, 'docker'), 0o755);
  const run = (env = {}) =>
    spawnSync('sh', [join(root, 'deploy/install.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        HOME: home,
        OLVOS_REPO_RAW: `file://${root.replace(/\/$/, '')}`,
        OLVOS_WAIT: '1',
        ...env,
      },
    });
  const settings = () =>
    Object.fromEntries(
      readFileSync(join(dir, '.env'), 'utf8')
        .trim()
        .split('\n')
        .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
  const compose = () => readFileSync(join(dir, 'docker-compose.yml'), 'utf8');
  const calls = () => readFileSync(join(home, 'calls'), 'utf8');
  return { home, dir, run, settings, compose, calls };
}

const CASES = [
  ['computer', {}, 'docker-compose.yml', 'http://127.0.0.1:5173'],
  ['network', { OLVOS_ADDRESS: '192.168.1.10' }, 'docker-compose.yml', 'http://192.168.1.10:5173'],
  ['tailscale', {}, 'deploy/tailscale/docker-compose.yml', 'https://olvos.made-up.ts.net'],
  [
    'cloudflare',
    { OLVOS_DOMAIN: 'olvos.made-up.test', CLOUDFLARE_TUNNEL_TOKEN: 'made-up' },
    'deploy/cloudflare-tunnel/docker-compose.yml',
    'https://olvos.made-up.test',
  ],
  ['server', { OLVOS_DOMAIN: 'olvos.made-up.test' }, 'deploy/vps/docker-compose.yml', 'https://olvos.made-up.test'],
];

for (const [setup, env, file, address] of CASES) {
  test(`the installer sets Olvos up for "${setup}"`, t => {
    const m = machine(t);
    const first = m.run({ OLVOS_SETUP: setup, ...env });
    assert.equal(first.status, 0, first.stderr);
    assert.ok(first.stdout.includes(`Open ${address}\u001b`), first.stdout);
    assert.equal(m.compose(), readFileSync(join(root, file), 'utf8'));
    assert.match(m.calls(), /compose up -d --remove-orphans/);
    const { OLVOS_PASSWORD: password = '' } = m.settings();
    if (setup === 'computer') assert.equal(password, '');
    else assert.ok(password.length >= 12, 'other devices can reach it, so it has a password');
    if (password) assert.ok(!first.stdout.includes(password), 'nobody was asked, so the output may be a log');
    assert.equal(statSync(join(m.dir, '.env')).mode & 0o077, 0, 'only its owner can read the password');

    // Again, as an update: nothing to answer, and the person's own settings stay.
    writeFileSync(join(m.dir, '.env'), `${readFileSync(join(m.dir, '.env'), 'utf8')}OLVOS_2FA=totp\n`);
    const again = m.run();
    assert.equal(again.status, 0, again.stderr);
    assert.equal(m.settings().OLVOS_PASSWORD ?? '', password);
    assert.equal(m.settings().OLVOS_2FA, 'totp');
    assert.ok(again.stdout.includes(`Open ${address}\u001b`), 'the address in use stays');
  });
}

test('a server set up before the installer asked anything keeps working', t => {
  const m = machine(t);
  spawnSync('mkdir', [m.dir]);
  writeFileSync(join(m.dir, '.env'), 'OLVOS_DOMAIN=olvos.made-up.test\nOLVOS_PASSWORD=made-up-passphrase\n');
  const run = m.run();
  assert.equal(run.status, 0, run.stderr);
  assert.equal(m.settings().OLVOS_PASSWORD, 'made-up-passphrase');
  assert.equal(m.compose(), readFileSync(join(root, 'deploy/vps/docker-compose.yml'), 'utf8'));
});

test('without a Tailscale sign-in the installer shows the link, then says to run it again', t => {
  const m = machine(t);
  writeFileSync(
    join(m.home, 'status.json'),
    '{\n  "BackendState": "NeedsLogin",\n  "AuthURL": "https://login.tailscale.com/a/made-up"\n}',
  );
  const run = m.run({ OLVOS_SETUP: 'tailscale' });
  assert.equal(run.status, 1);
  assert.ok(run.stdout.includes('account is enough): https://login.tailscale.com/a/made-up'), run.stdout);
  assert.match(run.stderr, /Run this again/);
});

test('an address or a setup that cannot work is refused before anything starts', t => {
  for (const env of [
    { OLVOS_SETUP: 'cloud' },
    { OLVOS_SETUP: 'server', OLVOS_DOMAIN: 'olvos.example.com' },
    { OLVOS_SETUP: 'cloudflare', OLVOS_DOMAIN: 'olvos.made-up.test', CLOUDFLARE_TUNNEL_TOKEN: 'two words' },
  ]) {
    const m = machine(t);
    assert.equal(m.run(env).status, 1);
    assert.doesNotMatch(m.calls(), /up -d/);
  }
});
