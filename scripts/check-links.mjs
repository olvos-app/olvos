#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every relative link in the Markdown files leads to a file in the repository, and every #anchor to a heading there.
// Links to other sites aren't asked: the check must pass without a network.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const withoutCode = text => text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/<!--[\s\S]*?-->/g, '');

/** A heading's anchor as GitHub makes it: lower case, punctuation dropped, spaces to hyphens. */
export function anchorOf(heading) {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}
/** Every anchor on a page: its headings (a repeated one gets -1, -2…) and any id written by hand. */
export function anchorsOf(text) {
  const seen = new Map();
  const anchors = new Set([...text.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]));
  for (const [, heading] of withoutCode(text).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const base = anchorOf(heading);
    const times = seen.get(base) ?? 0;
    anchors.add(times ? `${base}-${times}` : base);
    seen.set(base, times + 1);
  }
  return anchors;
}
/** The addresses a page links to or shows, in Markdown or HTML. */
export function linksOf(text) {
  const prose = withoutCode(text).replace(/`[^`\n]*`/g, '');
  return [
    ...[...prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map(match => match[1]),
    ...[...prose.matchAll(/^\[[^\]]+\]:\s*(\S+)/gm)].map(match => match[1]),
    ...[...prose.matchAll(/\s(?:href|src|srcset)="([^"]+)"/g)].map(match => match[1]),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // What git keeps, by its exact name: a private file, or one in another case, is there on this disk but not on GitHub.
  const kept = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(file => file && existsSync(join(root, file)));
  const known = new Set(kept);
  for (const file of kept) for (let dir = dirname(file); dir !== '.'; dir = dirname(dir)) known.add(dir);
  const files = kept.filter(file => file.endsWith('.md') && !file.includes('THIRD_PARTY_NOTICES'));
  const problems = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const link of linksOf(text)) {
      if (/^[a-z][a-z+.-]*:|^\/\//i.test(link)) continue;
      const [path, anchor] = link.split('#');
      const target = path ? relative(root, resolve(root, dirname(file), decodeURI(path))) : file;
      if (target && !known.has(target)) {
        problems.push(`${file}: ${link} (not in the repository)`);
      } else if (anchor && target.endsWith('.md') && !anchorsOf(readFileSync(join(root, target), 'utf8')).has(anchor)) {
        problems.push(`${file}: ${link} (no such heading)`);
      }
    }
  }
  if (problems.length) {
    console.error(`✗ Links that lead nowhere:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`Links check passed (${files.length} Markdown files).`);
}
