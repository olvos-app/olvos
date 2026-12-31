#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Checks translations against src/i18n/en: keys exist in English, keep its {{placeholders}} and aren't empty.
// Missing keys fall back to English and count against coverage.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLURAL = /_(zero|one|two|few|many|other)$/;
// A format after the name ("{{label, midsentence}}") is the language's own choice, so only the name must match.
const placeholders = text => [...String(text).matchAll(/{{\s*([\w.]+)\s*(?:,[^}]*)?}}/g)].map(m => m[1]).sort();

/** Every leaf as "path" → value; arrays count as one leaf. */
function leaves(value, prefix = '', out = new Map()) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, inner] of Object.entries(value)) leaves(inner, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out.set(prefix, value);
  }
  return out;
}
const base = path => path.replace(PLURAL, '');

/** One catalogue against English: problems, and how many English keys it translates (a plural counts once). */
export function compareCatalogue(english, translated) {
  const source = leaves(english);
  const target = leaves(translated);
  const sourceBases = new Map();
  for (const [path, value] of source) sourceBases.set(base(path), [...(sourceBases.get(base(path)) ?? []), value]);
  const problems = [];
  const covered = new Set();
  for (const [path, value] of target) {
    const originals = source.has(path) ? [source.get(path)] : sourceBases.get(base(path));
    if (!originals) {
      problems.push(`${path}: not in English`);
      continue;
    }
    covered.add(base(path));
    if (Array.isArray(originals[0])) {
      if (!Array.isArray(value) || value.length !== originals[0].length) {
        problems.push(`${path}: needs ${originals[0].length} items`);
      } else if (value.some(v => typeof v !== 'string' || !v.trim())) {
        problems.push(`${path}: an item is empty`);
      } else {
        value.forEach((item, i) => {
          const [want, got] = [placeholders(originals[0][i]), placeholders(item)];
          if (want.join() !== got.join()) {
            problems.push(`${path}[${i}]: placeholders ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
          }
        });
      }
      continue;
    }
    // Empty only where English is empty too (a placeholder left blank on purpose).
    if (typeof value !== 'string' || (!value.trim() && String(originals[0]).trim())) {
      problems.push(`${path}: empty`);
      continue;
    }
    // A plural form may leave out {{count}} ("One account"), or say it where English doesn't: Russian _one is also 21,
    // and a language with one form for every number counts everyone rather than say "0 more".
    const want = [...new Set(originals.flatMap(placeholders))].sort();
    const got = placeholders(value);
    const plural = PLURAL.test(path);
    const counted = plural && got.includes('count');
    const missing = want.filter(p => !got.includes(p) && !(plural && p === 'count') && !(counted && p === 'more'));
    const extra = got.filter(p => !want.includes(p) && !(plural && p === 'count'));
    if (missing.length || extra.length) {
      problems.push(`${path}: placeholders ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
    }
  }
  return { problems, covered: covered.size, total: sourceBases.size };
}

/** Every language folder against English: problems per file, and coverage per language. */
export function checkTranslations(root) {
  const english = Object.fromEntries(
    readdirSync(join(root, 'en'))
      .filter(f => f.endsWith('.json'))
      .map(f => [f, JSON.parse(readFileSync(join(root, 'en', f), 'utf8'))]),
  );
  const total = Object.values(english).reduce(
    (n, catalogue) => n + new Set([...leaves(catalogue).keys()].map(base)).size,
    0,
  );
  const languages = readdirSync(root, { withFileTypes: true })
    // A language is a folder of catalogues: other folders here (the code that adds each area's text) are not.
    .filter(d => d.isDirectory() && d.name !== 'en' && readdirSync(join(root, d.name)).some(f => f.endsWith('.json')))
    .map(d => d.name);
  return languages.map(language => {
    const problems = [];
    let covered = 0;
    for (const file of readdirSync(join(root, language)).filter(f => f.endsWith('.json'))) {
      if (!english[file]) {
        problems.push(`${language}/${file}: no English catalogue of that name`);
        continue;
      }
      const result = compareCatalogue(english[file], JSON.parse(readFileSync(join(root, language, file), 'utf8')));
      problems.push(...result.problems.map(p => `${language}/${file} ${p}`));
      covered += result.covered;
    }
    return { language, problems, covered, total, complete: covered === total && !problems.length };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n');
  if (!existsSync(root)) process.exit(0);
  const results = checkTranslations(root);
  let failed = false;
  for (const r of results) {
    console.log(`${r.language}: ${r.covered} of ${r.total} texts (${Math.floor((r.covered / r.total) * 100)}%)`);
    for (const p of r.problems) console.error(`  ✗ ${p}`);
    failed ||= r.problems.length > 0;
  }
  process.exit(failed ? 1 : 0);
}
