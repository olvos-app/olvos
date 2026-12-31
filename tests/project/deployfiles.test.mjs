// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The deployment files people copy: each one behind a proxy tells Olvos to use the visitor's address the proxy passes
// on, or everyone would share one address, and one stranger's wrong passwords would lock the household out.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

for (const file of [
  'deploy/vps/docker-compose.yml',
  'deploy/cloudflare-tunnel/docker-compose.yml',
  'deploy/tailscale/docker-compose.yml',
]) {
  test(`${file} trusts its proxy, and only its proxy can reach Olvos`, () => {
    const olvos = /\n {2}olvos:\n((?: {4}.*\n|\n)+)/.exec(read(file))[1];
    assert.match(olvos, /OLVOS_TRUST_PROXY: 'true'/);
    assert.doesNotMatch(olvos, /^ {4}ports:/m);
    // Two-factor and the other optional settings are only read from what reaches the container.
    assert.match(olvos, /^ {4}env_file: \.env$/m);
  });
}

test('with Docker Compose every setting in .env reaches Olvos', () => {
  assert.match(read('docker-compose.yml'), /env_file:\n\s+- path: \.env\n\s+required: false/);
});

const IMAGE = 'ghcr.io/olvos-app/olvos:latest';
for (const file of [
  'docker-compose.yml',
  'render.yaml',
  'fly.toml',
  'deploy/vps/docker-compose.yml',
  'deploy/cloudflare-tunnel/docker-compose.yml',
  'deploy/tailscale/docker-compose.yml',
  'deploy/kubernetes/olvos.yaml',
  'deploy/nas/docker-compose.yml',
  'deploy/unraid.xml',
]) {
  test(`${file} runs the published image and keeps the data`, () => {
    const text = read(file);
    assert.ok(text.includes(IMAGE), 'nobody needs a fork or a build');
    assert.match(text, /\/data\b/);
  });
}

test('a cluster never starts a second copy on the same database', () => {
  const text = read('deploy/kubernetes/olvos.yaml');
  assert.match(text, /replicas: 1$/m);
  assert.match(text, /strategy: \{ type: Recreate \}/);
});

test('the front page’s hosting links lead to sections the guide has', () => {
  const slugs = [...read('docs/deploy.md').matchAll(/^## (.+)$/gm)].map(([, title]) =>
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-'),
  );
  const hosts = /const HOSTS = \[([\s\S]*?)\n\];/.exec(read('docs/.vitepress/theme/Landing.vue'))[1];
  const anchors = [...hosts.matchAll(/, '([a-z-]+)'\]/g)].map(([, anchor]) => anchor);
  assert.ok(anchors.length >= 8);
  for (const anchor of anchors) assert.ok(slugs.includes(anchor), anchor);
});

test('Tailscale forwards to Olvos by a name that is not its own', () => {
  const text = read('deploy/tailscale/docker-compose.yml');
  const [, host] = /"Proxy": "http:\/\/([a-z]+):5173"/.exec(text);
  assert.match(text, new RegExp(`aliases: \\[${host}\\]`));
  assert.doesNotMatch(text, new RegExp(`hostname: .*${host}\\b`));
});
