#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Ratchet on interface text hard-coded in components rather than src/i18n: counts may only fall, new files start at
// zero. After moving text out, `--update` writes the lower baseline.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE = join(root, 'scripts', 'interface-text-baseline.json');

const CODE_START =
  /^\s*(import|export|const|let|var|return|if|else|case|type|interface|function|throw|await|\/\/|\/\*|\*)\b/;
const PATTERNS = [
  // Text between tags on one line: <strong>Opening your workspace…</strong>
  /(?<![=-])>([^<>{}`]*\p{L}{2,}[^<>{}`]*)</gu,
  // Text-bearing attributes: label="Detail", aria-label="Search"
  /\b(?:label|title|placeholder|aria-label|hint|subtitle|info|alt|summary|description)="[^"]*\p{L}{2,}[^"]*"/gu,
  // Sentences in quotes: 'Could not open your workspace'
  /(['"])\p{Lu}\p{Ll}+ [^'"\n]*\p{L}{2,}[^'"\n]*\1/gu,
  // A one-word name given as a label: label: 'Everything'
  /\b(?:label|title|placeholder|hint|subtitle): '\p{Lu}\p{Ll}{2,}'/gu,
  // A sentence built in a template literal: `Loading ${label}`
  /`\p{Lu}\p{Ll}+ [^`]*\$\{/gu,
];

/** Hard-coded interface text in one TSX source. Lines marked `convention: allow text` are reviewed exceptions. */
export function countText(source) {
  let count = 0;
  let comment = false;
  for (const raw of source.split('\n')) {
    if (raw.includes('convention: allow text')) continue;
    let line = raw;
    if (comment) {
      if (!line.includes('*/')) continue;
      line = line.slice(line.indexOf('*/') + 2);
      comment = false;
    }
    line = line.replace(/\{\/\*.*?\*\/\}/g, '').replace(/\/\*.*?\*\//g, '');
    if (line.includes('/*')) {
      comment = true;
      line = line.slice(0, line.indexOf('/*'));
    }
    line = line.replace(/(^|[^:])\/\/.*$/, '$1');
    if (/^\s*import\b/.test(line)) continue;
    for (const re of PATTERNS) {
      for (const match of line.matchAll(re)) {
        // A quoted name used as a key or compared, not shown: page === 'Cash flow', { name: 'Cash flow' }
        const before = line.slice(0, match.index);
        const after = line.slice(match.index + match[0].length);
        // Between > and < can be code: comparisons, a type's & and |, or a field after a generic (`Promise<T>; a<`).
        if (match[0][0] === '>' && /\? |'|&|\||;\s*\w+:/.test(match[1] ?? '')) continue;
        if (match[0][0] === "'" || match[0][0] === '"') {
          if (
            /(===|!==|\bname:|\bcase|\bnavigate\(|\bgo\(|\[|, |[\w-]=)\s*$/.test(before) ||
            /^\s*(:|\]|,\s*'|\)\s*\?)/.test(after)
          ) {
            continue;
          }
        }
        count += 1;
      }
    }
    // A line of plain text inside JSX: "Retry workspace", "Done", or text around a value: "Page {n} of"
    const trimmed = line.trim();
    if (!CODE_START.test(trimmed) && /^\p{Lu}\p{Ll}+ \{[^{}]+\}/u.test(trimmed)) {
      count += 1;
      continue;
    }
    if (
      !CODE_START.test(trimmed) &&
      /^\p{Lu}[^=;{}()<>`'"]*\p{Ll}[^=;{}()<>`'"]*$/u.test(trimmed) &&
      (/\p{L}{2,} \p{L}/u.test(trimmed) || /^\p{Lu}\p{Ll}{2,}$/u.test(trimmed))
    ) {
      count += 1;
    }
  }
  return count;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.tsx')) out.push(relative(root, full));
  }
  return out;
}

export function currentCounts() {
  return Object.fromEntries(
    walk(join(root, 'src'))
      .sort()
      .map(file => [file, countText(readFileSync(join(root, file), 'utf8'))]),
  );
}

export function readBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE, 'utf8'));
  } catch {
    return {};
  }
}

/** Files whose text count went up (or new files with any). */
export function regressions(counts = currentCounts(), baseline = readBaseline()) {
  return Object.entries(counts)
    .filter(([file, n]) => n > (baseline[file] ?? 0))
    .map(([file, n]) => ({ file, count: n, allowed: baseline[file] ?? 0 }));
}

/** Files allowed more text than they have (moved out, or the file is gone), so the baseline should be lowered. */
export function slack(counts = currentCounts(), baseline = readBaseline()) {
  return Object.entries(baseline)
    .filter(([file, allowed]) => allowed > (counts[file] ?? 0))
    .map(([file, allowed]) => ({ file, count: counts[file] ?? 0, allowed }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const counts = currentCounts();
  if (process.argv.includes('--update')) {
    const kept = Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
    writeFileSync(BASELINE, `${JSON.stringify(kept, null, 2)}\n`);
    const total = Object.values(kept).reduce((s, n) => s + n, 0);
    console.log(`Baseline written: ${total} pieces of text in ${Object.keys(kept).length} files still to move.`);
  } else {
    const rows = Object.entries(counts)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]);
    for (const [file, n] of rows.slice(0, 30)) console.log(`${String(n).padStart(5)}  ${file}`);
    console.log(`${rows.reduce((s, [, n]) => s + n, 0)} pieces of interface text in ${rows.length} files.`);
  }
}
