#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Conventional Commits, kept simple: `type(scope): summary`, imperative, lower-case start, ≤ 72 chars,
// no trailing full stop. Used by the commit-msg hook (file argument) and CI for PR titles (--text).
//   feat(connectors): add Revolut
//   fix(cash-flow): count card repayments as transfers
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TYPES = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
  'security',
];

export function checkMessage(message) {
  const subject = String(message).split('\n')[0].trim();
  if (/^(Merge|Revert|fixup!|squash!) /.test(subject)) return null;
  const match = subject.match(/^([a-z]+)(\(([a-z0-9-]+)\))?(!)?: (.+)$/);
  if (!match) {
    return 'Use “type(scope): summary”, e.g. “feat(connectors): add Revolut” or “fix: correct card repayments”.';
  }
  const [, type, , , , summary] = match;
  if (!TYPES.includes(type)) return `Unknown type “${type}”. Use one of: ${TYPES.join(', ')}.`;
  if (subject.length > 72) return `Keep the first line within 72 characters (now ${subject.length}).`;
  if (/^[A-Z][a-z]/.test(summary)) return 'Start the summary in lower case: “add Revolut”, not “Add Revolut”.';
  if (/\.$/.test(summary)) return 'No full stop at the end of the summary.';
  if (/^(added|adds|fixed|fixes|updated|updates|changed|changes|removed|removes)\b/i.test(summary)) {
    return 'Write the summary in the imperative: “add”, “fix”, “update” (as in “this commit will …”).';
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = process.argv[2] === '--text' ? process.argv.slice(3).join(' ') : readFileSync(process.argv[2], 'utf8');
  const problem = checkMessage(text.replace(/^#.*$/gm, ''));
  if (problem) {
    console.error(`✗ Commit message: ${problem}\n  Got: ${text.split('\n')[0]}`);
    process.exit(1);
  }
}
