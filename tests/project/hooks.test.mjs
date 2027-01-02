// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Installing copies the two hooks, so a branch someone checks out can't bring hooks of its own.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { withFolder } from '../lib/store.mjs';

test('git hooks are copied, never run from the checkout, and your own stay', () =>
  withFolder(folder => {
    const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8' }).trim();
    const install = () => execFileSync(process.execPath, [resolve('scripts/install-hooks.mjs')], { cwd: folder });
    const hook = name => join(folder, '.git/hooks', name);
    git('init', '-q');
    cpSync('.githooks', join(folder, '.githooks'), { recursive: true });
    writeFileSync(join(folder, '.githooks/post-checkout'), '#!/bin/sh\n# The Olvos Authors\n');
    git('config', 'core.hooksPath', '.githooks');
    install();
    assert.equal(git('config', '--default', '', 'core.hooksPath'), '');
    assert.equal(readFileSync(hook('pre-commit'), 'utf8'), readFileSync('.githooks/pre-commit', 'utf8'));
    assert.ok(statSync(hook('commit-msg')).mode & 0o100);
    assert.equal(existsSync(hook('post-checkout')), false, 'only the two that are known');
    writeFileSync(hook('pre-commit'), '#!/bin/sh\necho mine\n');
    install();
    assert.match(readFileSync(hook('pre-commit'), 'utf8'), /mine/);
  }));

test('one folder of hooks for every repository on the computer is left alone', () =>
  withFolder(folder => {
    const shared = join(folder, 'everyones-hooks');
    const checkout = join(folder, 'checkout');
    mkdirSync(shared);
    mkdirSync(checkout);
    writeFileSync(join(folder, 'gitconfig'), `[core]\n\thooksPath = ${shared}\n`);
    const env = { ...process.env, GIT_CONFIG_GLOBAL: join(folder, 'gitconfig') };
    const git = (...args) => execFileSync('git', args, { cwd: checkout, env, encoding: 'utf8' }).trim();
    git('init', '-q');
    cpSync('.githooks', join(checkout, '.githooks'), { recursive: true });
    for (let times = 0; times < 2; times++) {
      execFileSync(process.execPath, [resolve('scripts/install-hooks.mjs')], { cwd: checkout, env });
      assert.deepEqual(readdirSync(shared), []);
      assert.ok(existsSync(join(checkout, '.git/hooks/pre-commit')));
      assert.equal(realpathSync(git('config', 'core.hooksPath')), realpathSync(join(checkout, '.git/hooks')));
    }
  }));
