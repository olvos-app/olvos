#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Runs on `npm install` (the "prepare" script): points git at the repository's hooks in .githooks/,
// so the secret scan runs before every commit. Does nothing outside a git checkout (e.g. in Docker).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.git')) {
  try {
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'ignore' });
  } catch {
    // git not available: hooks are optional, CI still checks.
  }
}
