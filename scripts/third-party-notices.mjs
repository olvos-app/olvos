// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Writes THIRD_PARTY_NOTICES.md for every redistributed package (server image and browser bundle); `--check` fails when
// it is out of date or a licence isn't on the AGPL-compatible allowlist.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'THIRD_PARTY_NOTICES.md');

// Licences that may be combined with AGPL-3.0 code and redistributed with it.
export const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  'OFL-1.1',
  'Python-2.0',
  'Zlib',
]);

const builtins = new Set([...builtinModules, ...builtinModules.map(m => `node:${m}`)]);
const packageName = spec => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

function files(dir, pattern) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, pattern);
    return pattern.test(name) ? [path] : [];
  });
}

/** Packages the browser bundle imports: bare specifiers in src/, which Vite bundles with their dependencies. */
function bundledRoots() {
  const found = new Set();
  for (const file of files(join(root, 'src'), /\.(ts|tsx|mjs|css)$/)) {
    const text = readFileSync(file, 'utf8');
    for (const [, spec] of text.matchAll(/(?:from\s+|import\s+|@import\s+)['"]([^'"./][^'"]*)['"]/g)) {
      if (!builtins.has(spec)) found.add(packageName(spec));
    }
  }
  return found;
}

function resolve(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return candidate;
    if (dir === root || dir === dirname(dir)) return null;
  }
}

function licenceOf(pkg) {
  const value = pkg.license ?? pkg.licenses;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(v => v.type ?? v).join(' OR ');
  return value?.type ?? 'UNKNOWN';
}

/** A licence expression passes when at least one permitted alternative satisfies every required term. */
export function allowed(expression) {
  const tokens = expression.match(/[()]|[^\s()]+/g) ?? [];
  let at = 0;
  // AND binds tighter than OR. Both sides are always read, so a malformed one is noticed.
  const either = () => {
    let passes = both();
    while (tokens[at] === 'OR') {
      at++;
      passes = both() || passes;
    }
    return passes;
  };
  const both = () => {
    let passes = term();
    while (tokens[at] === 'AND') {
      at++;
      passes = term() && passes;
    }
    return passes;
  };
  const term = () => {
    const token = tokens[at++];
    if (token !== '(') return ALLOWED.has(token);
    const passes = either();
    return tokens[at++] === ')' && passes;
  };
  return either() && at === tokens.length;
}

function licenceTexts(dir) {
  return readdirSync(dir)
    .filter(name => /^(licen[cs]e|copying|notice)/i.test(name) && statSync(join(dir, name)).isFile())
    .sort()
    .map(name => readFileSync(join(dir, name), 'utf8').trim());
}

/**
 * Where the lockfile puts each package the Docker image installs (`npm ci --omit=dev`): all but the development ones,
 * so with optional peers that something else brought in.
 */
export const shippedPaths = lock =>
  Object.entries(lock.packages)
    .filter(([path, entry]) => path && !entry.dev && !entry.link)
    .map(([path]) => path);

export function collect() {
  const own = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const queue = [...new Set([...Object.keys(own.dependencies ?? {}), ...bundledRoots()])].map(name => [name, root]);
  for (const path of shippedPaths(lock)) {
    // Not there: optional, and for another platform.
    if (!existsSync(join(root, path, 'package.json'))) continue;
    const at = path.lastIndexOf('node_modules/');
    queue.push([path.slice(at + 'node_modules/'.length), join(root, path.slice(0, at))]);
  }
  const seen = new Map();
  while (queue.length) {
    const [name, from] = queue.shift();
    const manifest = resolve(name, from);
    if (!manifest) throw Error(`${name} is imported but not installed: run npm ci`);
    if (seen.has(manifest)) continue;
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    const dir = dirname(manifest);
    seen.set(manifest, {
      name: pkg.name,
      version: pkg.version,
      licence: licenceOf(pkg),
      homepage: pkg.homepage ?? (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url) ?? '',
      texts: licenceTexts(dir),
    });
    for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push([dep, dir]);
  }
  // The same package and version installed in several places is one entry.
  const unique = new Map([...seen.values()].map(p => [`${p.name}@${p.version}`, p]));
  return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

export function render(packages) {
  const lines = [
    '# Third-party notices',
    '',
    'Olvos is licensed under the [GNU AGPL-3.0](LICENSE). It redistributes the open source packages below, in the',
    'container image and in the browser app, under their own licences. This file is generated by',
    '`node scripts/third-party-notices.mjs`; do not edit it by hand.',
    '',
    'The interface components in `src/components/ui/primitives/` are adapted from [shadcn/ui](https://ui.shadcn.com)',
    '(MIT License, Copyright (c) 2023 shadcn).',
    '',
    '| Package | Version | Licence |',
    '| ------- | ------- | ------- |',
    ...packages.map(p => `| ${p.name} | ${p.version} | ${p.licence} |`),
    '',
    '## Licence texts',
    '',
  ];
  for (const p of packages) {
    lines.push(
      `### ${p.name} ${p.version}`,
      '',
      `Licence: ${p.licence}${p.homepage ? ` · ${p.homepage.replace(/^git\+/, '')}` : ''}`,
      '',
    );
    if (p.texts.length) for (const text of p.texts) lines.push('```text', text.replaceAll('```', "'''"), '```', '');
    else lines.push(`The package ships no licence file; it declares ${p.licence} in its package.json.`, '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const packages = collect();
  const refused = packages.filter(p => !allowed(p.licence));
  for (const p of refused) console.error(`✗ ${p.name}@${p.version}: licence "${p.licence}" is not on the allowlist`);
  const text = render(packages);
  if (process.argv.includes('--check')) {
    const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
    if (current !== text) {
      console.error('✗ THIRD_PARTY_NOTICES.md is out of date: run node scripts/third-party-notices.mjs');
    }
    if (refused.length || current !== text) process.exit(1);
    console.log(`Third-party notices are up to date (${packages.length} packages, all licences allowed).`);
  } else {
    writeFileSync(OUT, text);
    console.log(`Wrote THIRD_PARTY_NOTICES.md (${packages.length} packages).`);
    if (refused.length) process.exit(1);
  }
}
