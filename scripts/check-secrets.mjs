#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Refuses secrets or personal data in the repository (`npm run check`, pre-commit with --staged, CI).
// A reviewed false positive is allowed with `secret-scan: allow` on the same line.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

// Files that must never be committed, whatever they contain.
const FORBIDDEN_FILES = [
  {
    test: p => /(^|\/)\.env$/.test(p) || (/(^|\/)\.env\.[^/]+$/.test(p) && !p.endsWith('.env.example')),
    why: 'environment file (use .env.example for documentation)',
  },
  { test: p => /\.(pem|key|p12|pfx)$/i.test(p), why: 'private key or certificate' },
  { test: p => /\.(sqlite|sqlite-wal|sqlite-shm|db)$/i.test(p), why: 'database file' },
  { test: p => basename(p) === 'source-key', why: 'Olvos encryption key' },
  { test: p => /(^|\/)data\//.test(p), why: 'local data directory' },
  { test: p => /(^|\/)private\//.test(p), why: 'private notes' },
  { test: p => /olvos-(backup|accounts)-.*\.json$/.test(p), why: 'Olvos backup or export' },
  {
    test: p => !p.includes('/') && /\.(xlsx|xls|csv|pdf)$/i.test(p),
    why: 'statement or export at the repository root',
  },
];

// Content that looks like a real secret.
const PATTERNS = [
  {
    re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----\s*\n\s*[A-Za-z0-9+/=]{40,}/,
    why: 'private key',
  },
  { re: /\bAKIA[0-9A-Z]{16}\b/, why: 'AWS access key' },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/, why: 'GitHub token' },
  { re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, why: 'Slack token' },
  { re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/, why: 'Stripe live key' },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/, why: 'Google API key' },
  { re: /\bctx7sk-[0-9a-f-]{20,}\b/, why: 'Context7 API key' },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\b/, why: 'JSON web token' },
  {
    // The value runs to the matching quote, spaces included, so a pasted passphrase counts. Group 2 is the value.
    re: /\b(?:password|passwd|secret|api[_-]?key|token)['"]?\s*[:=]\s*(['"`])((?:\\.|(?!\1)[^\\\n]){12,})\1/i,
    why: 'hard-coded credential',
    syntheticAllowed: true,
  },
];
// In tests and fixtures an assignment passes only when its value names itself synthetic (as text or base64).
const SYNTHETIC_PATHS = [/^tests\//, /^server\/connectors\/_template\/fixture\.mjs$/];
// Language files label fields ("password"), never hold credentials; the other patterns still apply.
const TEXT_FILES = /^src\/i18n\/.*\.json$/;
// A value that is mostly interpolation (`olvos_${randomBytes(32)}`, "$(head -c 24 /dev/urandom | base64)") is generated,
// not pasted: only the literal text around it counts.
const SHELL = /\.(?:sh|bash|zsh)$/;
const generated = (path, quote, value) => {
  const interpolated =
    quote === '`'
      ? value.replace(/(?<!\\)\$\{[^}]*\}/g, '')
      : quote === '"' && SHELL.test(path)
        ? value.replace(/\$\{[^}]*\}|\$\([^)]*\)/g, '')
        : null;
  return interpolated !== null && interpolated !== value && interpolated.length < 12;
};
const synthetic = value =>
  /synthetic/i.test(value) || /synthetic/i.test(Buffer.from(value, 'base64').toString('latin1'));

const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: Infinity });

function trackedFiles(staged) {
  if (existsSync(join(root, '.git'))) {
    const args = staged
      ? ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z']
      : ['ls-files', '--cached', '--others', '--exclude-standard', '-z'];
    return git(args).split('\0').filter(Boolean);
  }
  // Not a git repository yet: approximate with .gitignore'd folders skipped.
  const skip = new Set([
    'node_modules',
    '.git',
    'dist',
    'data',
    'private',
    'test-results',
    'playwright-report',
    '.playwright-mcp',
    'coverage',
  ]);
  const out = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(root, full));
    }
  })(root);
  // .env files are git-ignored, so without git there is no telling whether they would be committed.
  return out.filter(p => !/(^|\/)\.env(\.(?!example$)[^/]+)?$/.test(p));
}

const onDisk = path => readFileSync(join(root, path), 'utf8');
/** What the commit will hold, which the file on disk may no longer match. */
const inIndex = path => git(['show', `:${path}`]);

export function scan(files, read = onDisk) {
  const problems = [];
  for (const path of files) {
    const forbidden = FORBIDDEN_FILES.find(f => f.test(path));
    if (forbidden) {
      problems.push(`${path}: ${forbidden.why} must not be committed`);
      continue;
    }
    const fixture = SYNTHETIC_PATHS.some(re => re.test(path));
    let text;
    try {
      text = read(path);
    } catch (error) {
      // Deleted but not yet staged, or a link to a folder. Anything else unread must not pass as clean.
      if (error.code === 'ENOENT' || error.code === 'EISDIR') continue;
      throw error;
    }
    if (text.includes('\0')) continue; // binary
    const lines = text.split('\n');
    for (const { re, why, syntheticAllowed } of PATTERNS) {
      // Every match counts: an allowed line must not hide a real secret further down.
      if (syntheticAllowed && TEXT_FILES.test(path)) continue;
      for (const match of text.matchAll(new RegExp(re.source, `${re.flags}g`))) {
        const lineNumber = text.slice(0, match.index).split('\n').length;
        if (lines[lineNumber - 1].includes('secret-scan: allow')) continue;
        if (syntheticAllowed && generated(path, match[1], match[2])) continue;
        if (syntheticAllowed && fixture && synthetic(match[2])) continue;
        problems.push(`${path}:${lineNumber}: looks like a ${why}`);
      }
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const staged = process.argv.includes('--staged');
  const files = trackedFiles(staged);
  const problems = scan(files, staged ? inIndex : onDisk);
  if (problems.length) {
    console.error('Secret scan failed. These must not be committed:\n');
    for (const p of problems) console.error(`  ✗ ${p}`);
    console.error(
      '\nMove secrets to .env (see .env.example) or DATA_DIR. If a match is a reviewed false positive, add `secret-scan: allow` on that line.',
    );
    process.exit(1);
  }
  console.log(`Secret scan passed (${files.length} files).`);
}
