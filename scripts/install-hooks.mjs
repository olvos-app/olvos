#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Runs on `npm install` (the "prepare" script): copies the repository's hooks into git's own folder, so the secret scan
// runs before every commit. Copied, never pointed at: git would otherwise run any hook a checked-out branch brings,
// before anyone has read it. Does nothing outside a git checkout (e.g. in Docker).
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const ours = file => readFileSync(file, 'utf8').includes('The Olvos Authors');

if (existsSync('.git')) {
  try {
    // An earlier version pointed git at the folder in the checkout.
    if (readdirSync('.githooks').length && git('config', '--default', '', 'core.hooksPath') === '.githooks') {
      git('config', '--unset', 'core.hooksPath');
    }
    // This repository's own folder, also where git is set to run one folder of hooks for every repository: that one
    // isn't ours to write to, so git is pointed here for this repository alone.
    const folder = resolve(git('rev-parse', '--git-common-dir'), 'hooks');
    if (git('config', '--default', '', 'core.hooksPath')) git('config', '--local', 'core.hooksPath', folder);
    mkdirSync(folder, { recursive: true });
    for (const name of ['pre-commit', 'commit-msg']) {
      const hook = join(folder, name);
      // One of your own stays.
      if (existsSync(hook) && !ours(hook)) continue;
      copyFileSync(join('.githooks', name), hook);
      chmodSync(hook, 0o755);
    }
  } catch {
    // git not available: hooks are optional, CI still checks.
  }
}
