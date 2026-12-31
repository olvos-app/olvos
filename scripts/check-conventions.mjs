#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Enforces docs/code-guidelines.md and docs/design-guidelines.md in `npm run check`, pre-commit and CI. Every rule
// says why it exists and how to fix a violation.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { regressions, slack } from './interface-text.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set([
  'node_modules',
  'dist',
  'data',
  'private',
  '.git',
  'test-results',
  'playwright-report',
  '.playwright-mcp',
  '.claude',
  'coverage',
  // The phone app's build output: the screens copied into it, and what Gradle and Xcode make.
  'www',
  'build',
  '.gradle',
  'DerivedData',
]);
// The website's build output, and copies and generated code inside the phone app's projects (none of it is kept).
const SKIP_PATHS = new Set([
  'docs/.vitepress/dist',
  'docs/.vitepress/cache',
  'mobile/android/app/src/main/assets',
  'mobile/android/capacitor-cordova-android-plugins',
  'mobile/ios/App/App/public',
  'mobile/ios/capacitor-cordova-ios-plugins',
]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (SKIP_PATHS.has(relative(root, full))) continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(relative(root, full));
  }
  return out;
}

/** A finding on a line. Lines ending with `convention: allow <rule>` are a reviewed exception. */
function scanLines(files, re, rule, problems, { skipComments = false } = {}) {
  for (const file of files) {
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (line.includes(`convention: allow ${rule.id}`)) return;
      const code = skipComments ? line.replace(/\/\/.*$|\/\*.*?\*\/|^\s*\*.*$/g, '') : line;
      if (re.test(code)) problems.push({ rule, where: `${file}:${i + 1}`, text: line.trim().slice(0, 120) });
    });
  }
}

const RULES = {
  scale: {
    id: 'scale',
    why: 'Type sizes, weights and corner radii come from one scale (tokens.css), so every screen rhymes.',
    fix: 'Use var(--text-*), var(--weight-*) or var(--radius*). Need a new step? Discuss it, then add a token to tokens.css.',
  },
  color: {
    id: 'color',
    why: 'Colours come only from design tokens (src/styles/tokens.css), so light/dark mode and accent colours work everywhere.',
    fix: 'Use var(--token). Need a new colour? Add a token (with light and dark values) to tokens.css.',
  },
  fetch: {
    id: 'fetch',
    why: 'All browser requests go through the API client in src/lib/api/ (errors, sign-in expiry, JSON handling in one place).',
    fix: "Use api('path', body) from src/lib/api.ts.",
  },
  serverAddress: {
    id: 'server-address',
    why: 'The server is addressed in one place (src/lib/server.ts), so a build served from elsewhere can name its server.',
    fix: "Wrap the path: serverUrl('/api/…') from src/lib/server.ts (or use api('path') from src/lib/api.ts).",
  },
  storage: {
    id: 'storage',
    why: 'Browser storage is read and written in one place, so keys stay namespaced (olvos-*) and backups include them.',
    fix: 'Add a preference in src/app/preferences.tsx and use usePreferences().',
  },
  console: {
    id: 'console',
    why: 'Logs can leak financial data; the browser must not log, and the server logs through one logger that redacts.',
    fix: 'Remove console.log. On the server use the logger from server/operations/log.mjs: what happened, never what is in the data.',
  },
  html: {
    id: 'html',
    why: 'Injecting HTML is the main cross-site-scripting risk.',
    fix: 'Render text with JSX; for images use <img src> (a data: URL is fine).',
  },
  exports: {
    id: 'exports',
    why: 'Named exports keep imports greppable and refactors safe.',
    fix: 'Use `export function Name` / `export const`. (Connector modules are the exception: one default export each.)',
  },
  components: {
    id: 'components',
    why: 'Predictable file names: one main component → PascalCase.tsx (AccountDialog.tsx); a collection of small parts → one lowercase word (ui.tsx, charts.tsx).',
    fix: 'Rename the file, e.g. src/components/identity/Logo.tsx.',
  },
  env: {
    id: 'env',
    why: 'Configuration is read and validated in one place (server/config.mjs) and documented in .env.example.',
    fix: 'Add the variable to loadConfig() in server/config.mjs, document it in .env.example, and pass config down.',
  },
  connectorFetch: {
    id: 'connector-fetch',
    why: 'Connectors must use createHttp() (timeouts, size limits, no redirects, safe errors) and ctx.fetch (testable).',
    fix: 'const http = createHttp({ provider: name, fetchImpl: ctx.fetch }); then http.json(url, options).',
  },
  connectorShape: {
    id: 'connector',
    why: 'Every source is registered, tested with a synthetic fixture, and named after its folder.',
    fix: 'See docs/connectors.md: `npm run new-connector -- <id> "<Name>" <category>` creates all of it.',
  },
  stable: {
    id: 'stable',
    why: '"stable" tells users a source was verified with a real account; anything else is beta.',
    fix: "Keep status: 'beta' until verified, then write status: 'stable', // verified with a real account (<month year>)",
  },
  todo: {
    id: 'todo',
    why: 'A TODO without an area or an issue rots. Each one says where it belongs and what is left.',
    fix: "Write TODO(area): what is left and why it isn't done yet (area: a folder or feature, e.g. i18n, connectors), or TODO(#123): … with an issue.",
  },
  header: {
    id: 'header',
    why: 'Every module says at the top what it is for, so newcomers (and agents) can navigate quickly.',
    fix: 'After the licence lines, add a // comment of one or two lines describing its purpose.',
  },
  serverImports: {
    id: 'server-imports',
    why: 'The server ships without the browser app source (src/), so an import from it crashes the container on start.',
    fix: 'Move code both sides need into shared/ and import it from there.',
  },
  map: {
    id: 'map',
    why: 'AGENTS.md is how newcomers and agents find their way, so every server module is on its map.',
    fix: 'Add the module to its area in the repository map in AGENTS.md (or take a removed one off).',
  },
  license: {
    id: 'license',
    why: 'Every source file carries its copyright and licence (SPDX), so copies keep the AGPL terms with them.',
    fix: 'Start the file (after any #! line) with the two SPDX lines used in every other file.',
  },
  buttons: {
    id: 'buttons',
    why: 'Buttons come from one recipe (src/components/ui/primitives/button.tsx); the old primary/secondary/ghost/danger classes no longer have styles.',
    fix: 'Use <Button variant="…">, or className={buttonVariants({ variant: "…" })} on a link or a Radix trigger.',
  },
  text: {
    id: 'text',
    why: 'Interface text lives in the language files (src/i18n/<language>/*.json), so Olvos can be translated; a file never gains text written in code.',
    fix: "Add the text to src/i18n/en/<area>.json and use t('key') from useTranslation().",
  },
  textBaseline: {
    id: 'text-baseline',
    why: 'The allowance for text written in code only falls: left too high, new text could slip in unnoticed.',
    fix: 'Run node scripts/interface-text.mjs --update and commit the lower baseline.',
  },
  punctuation: {
    id: 'punctuation',
    why: 'Interface text uses ordinary punctuation: a middle dot between facts or a long dash inside a sentence reads as machine-written and is harder to scan.',
    fix: 'Use a comma, a colon, a full stop or parentheses (a dash alone as the mark for "no value" is fine).',
  },
  apostrophe: {
    id: 'apostrophe',
    why: 'English interface text uses the typographic apostrophe (’) everywhere, so it looks the same on every screen.',
    fix: "Replace the straight ' after the letter with ’ (Option+Shift+] on a Mac, Alt+0146 on Windows).",
  },
  areaText: {
    id: 'area-text',
    why: "Only the shared text (common) is in the app's first file; another area's English text arrives with ./i18n/text/<area>, so a file that shows it without importing that would show raw keys.",
    fix: "Import the area beside the other imports, for example import '../i18n/text/tax';",
  },
  numberFormat: {
    id: 'number-format',
    why: 'Numbers people read follow the region setting: toFixed() always writes a dot.',
    fix: 'Use format() for money, formatPercent() or formatNumber() from src/lib/numbers.mjs; plainDecimal() for a field, a file or a drawing.',
  },
  tone: {
    id: 'tone',
    why: 'A gain is green and a loss red only when it is written as one: a figure that rounds to zero, or an unknown one, has no colour.',
    fix: 'Use toneOf(value) from src/lib/numbers.mjs instead of comparing with zero.',
  },
  layers: {
    id: 'layers',
    why: 'Inside src, pages use app and components, and those use lib, never the other way: a part can be read and moved without the screens above it.',
    fix: 'Move what both need down: into src/lib (no React state of the app), src/app or src/components.',
  },
  only: {
    id: 'only',
    why: '.only silently skips the rest of the test suite.',
    fix: 'Remove .only before committing.',
  },
};

/** The files git keeps or would add: a tool's ignored scratch (even under its own .gitignore) is not the project's. */
function projectFiles() {
  let listed;
  try {
    listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return walk(root); // not a git checkout, such as an exported copy
  }
  const walked = walk(root);
  const kept = new Set(walked);
  const files = listed.split('\0').filter(f => kept.has(f));
  // A copy inside another checkout's ignored folder gets an empty answer: then every file is checked.
  return files.length ? files : walked;
}

export function check() {
  const files = projectFiles();
  const problems = [];
  const src = files.filter(f => /^src\/.*\.(ts|tsx|mjs|css)$/.test(f));
  const srcCode = src.filter(f => !f.endsWith('.css'));
  const server = files.filter(f => /^(server|shared)\/.*\.mjs$/.test(f));

  // A file naming another area's text (useTranslation('tax'), t('tax:…')) imports that area's text itself.
  const areas = files
    .flatMap(f => f.match(/^src\/i18n\/en\/([a-z]+)\.json$/)?.[1] ?? [])
    .filter(area => area !== 'common');
  const prefixed = new RegExp(`['"\`](${areas.join('|')}):[A-Za-z]`, 'g');
  for (const file of srcCode.filter(f => /\.tsx?$/.test(f) && !f.startsWith('src/i18n/'))) {
    const code = readFileSync(join(root, file), 'utf8');
    const named = new Set([...code.matchAll(prefixed)].map(m => m[1]));
    for (const call of code.matchAll(/useTranslation\(\s*\[?((?:\s*['"][a-z]+['"]\s*,?)+)/g)) {
      for (const name of call[1].matchAll(/[a-z]+/g)) if (areas.includes(name[0])) named.add(name[0]);
    }
    for (const area of named) {
      if (!new RegExp(`import '[./]+/i18n/text/${area}';`).test(code)) {
        problems.push({ rule: RULES.areaText, where: file, text: `shows "${area}" text without importing it` });
      }
    }
  }
  for (const area of areas) {
    if (!files.includes(`src/i18n/text/${area}.ts`)) {
      problems.push({
        rule: RULES.areaText,
        where: `src/i18n/en/${area}.json`,
        text: 'has no src/i18n/text file adding it',
      });
    }
  }

  // Punctuation: no middle-dot separators in the language files or the page code, and no long dash inside a sentence.
  const languages = files.filter(f => /^src\/i18n\/[a-z-]+\/.*\.json$/.test(f));
  // Greek writes its semicolon as a raised dot right after a word; between facts the dot has a space before it.
  scanLines(
    languages.filter(f => !f.startsWith('src/i18n/el/')),
    /·|\S\s—\s\S/,
    RULES.punctuation,
    problems,
  );
  scanLines(
    languages.filter(f => f.startsWith('src/i18n/el/')),
    /(^|[\s"])·|\S\s—\s\S/,
    RULES.punctuation,
    problems,
  );
  scanLines(srcCode, /·/, RULES.punctuation, problems, { skipComments: true });
  scanLines(
    languages.filter(f => f.startsWith('src/i18n/en/')),
    /\p{L}'/u,
    RULES.apostrophe,
    problems,
  );

  // Type sizes, weights and radii: tokens only, outside tokens.css (0, 50%, inherit and var() are fine).
  scanLines(
    src.filter(f => f.endsWith('.css') && f !== 'src/styles/tokens.css'),
    /(font-size|border-[a-z-]*radius)\s*:\s*[^;]*\b\d+(\.\d+)?(px|rem|em)\b|font-weight\s*:\s*\d/,
    RULES.scale,
    problems,
    { skipComments: true },
  );
  scanLines(srcCode, /\b(fontSize|fontWeight|borderRadius)\s*:\s*\d/, RULES.scale, problems, { skipComments: true });

  // Colours: hex, rgb()/rgba(), hsl() only in tokens.css.
  scanLines(
    src.filter(f => f !== 'src/styles/tokens.css'),
    /#[0-9a-fA-F]{3,8}\b(?![-\w])|\b(rgba?|hsla?)\(/,
    RULES.color,
    problems,
    { skipComments: true },
  );
  scanLines(
    srcCode.filter(f => !f.startsWith('src/lib/api/')),
    /(^|[^.\w])fetch\(/,
    RULES.fetch,
    problems,
    { skipComments: true },
  );
  scanLines(srcCode, /(?<!serverUrl\()['"`]\/api\//, RULES.serverAddress, problems, { skipComments: true });
  const storageFiles = new Set([
    'src/app/preferences.tsx',
    'src/pages/overview/layout.mjs',
    'src/lib/detail.mjs',
    'src/pages/overview/GettingStarted.tsx',
    'src/components/settings/BackupPanel.tsx',
    'src/pages/settings/Data.tsx',
  ]);
  scanLines(
    srcCode.filter(f => !storageFiles.has(f)),
    /\b(localStorage|sessionStorage)\b/,
    RULES.storage,
    problems,
    { skipComments: true },
  );
  scanLines(srcCode, /\.toFixed\(/, RULES.numberFormat, problems, { skipComments: true });
  scanLines(srcCode, />=? 0 \? 'positive'/, RULES.tone, problems, { skipComments: true });
  scanLines(
    srcCode.filter(f => f.startsWith('src/lib/')),
    /(from|import\() ?'(\.\.\/)+(app|components|pages)\//,
    RULES.layers,
    problems,
  );
  // The shell and the assistant's panel load whole pages, each as its own file.
  const loadsPages = new Set(['src/app/App.tsx', 'src/components/shell/AssistantPanel.tsx']);
  scanLines(
    srcCode.filter(f => /^src\/(app|components)\//.test(f) && !loadsPages.has(f)),
    /(from|import\() ?'(\.\.\/)+pages\//,
    RULES.layers,
    problems,
  );
  scanLines(srcCode, /\bconsole\.(log|debug|info)\(/, RULES.console, problems, { skipComments: true });
  scanLines(
    server.filter(f => !['server/index.mjs', 'server/cli.mjs'].includes(f)),
    /\bconsole\.(log|debug|info)\(/,
    RULES.console,
    problems,
    { skipComments: true },
  );
  scanLines(srcCode, /dangerouslySetInnerHTML|\.innerHTML\s*=/, RULES.html, problems, { skipComments: true });
  // A bare button class in a className string: "primary", 'secondary', `danger …` (not primary-text and the like).
  scanLines(
    srcCode,
    /className=\{?["'`]([^"'`]*\s)?(primary|secondary|ghost|danger)(\s[^"'`]*)?["'`]/,
    RULES.buttons,
    problems,
    {
      skipComments: true,
    },
  );
  scanLines(srcCode, /^export default\b/, RULES.exports, problems);
  for (const f of files.filter(f => /^src\/(components|pages)\/.*\.tsx$/.test(f))) {
    if (!/^([A-Z][A-Za-z0-9]*|[a-z][a-z0-9]*)\.tsx$/.test(basename(f))) {
      problems.push({ rule: RULES.components, where: f, text: basename(f) });
    }
  }
  scanLines(
    files.filter(
      f => /^(server|shared|src)\/.*\.(mjs|ts|tsx)$/.test(f) && !['server/config.mjs', 'server/cli.mjs'].includes(f),
    ),
    /\bprocess\.env\b/,
    RULES.env,
    problems,
    { skipComments: true },
  );

  // Connectors.
  const connectorDir = join(root, 'server/connectors');
  const registry = readFileSync(join(connectorDir, 'index.mjs'), 'utf8');
  const connectorFiles = files.filter(
    f => /^server\/connectors\/(?!_template\/)[^/]+\/.*\.mjs$/.test(f) || /^server\/connectors\/lib\//.test(f),
  );
  scanLines(connectorFiles, /(^|[^.\w])fetch\(/, RULES.connectorFetch, problems, { skipComments: true });
  for (const id of readdirSync(connectorDir).filter(
    d => !d.startsWith('_') && d !== 'lib' && statSync(join(connectorDir, d)).isDirectory(),
  )) {
    const index = join(connectorDir, id, 'index.mjs');
    if (!existsSync(index)) {
      problems.push({ rule: RULES.connectorShape, where: `server/connectors/${id}`, text: 'missing index.mjs' });
      continue;
    }
    const text = readFileSync(index, 'utf8');
    const declared = text.match(/\bid:\s*'([^']+)'/)?.[1];
    if (declared !== id) {
      problems.push({
        rule: RULES.connectorShape,
        where: `server/connectors/${id}/index.mjs`,
        text: `id '${declared}' must equal the folder name`,
      });
    }
    if (!new RegExp(`from '\\./${id}/index\\.mjs'`).test(registry)) {
      problems.push({
        rule: RULES.connectorShape,
        where: 'server/connectors/index.mjs',
        text: `${id} is not registered`,
      });
    }
    if (!existsSync(join(root, 'tests/connectors', `${id}.fixture.mjs`))) {
      problems.push({
        rule: RULES.connectorShape,
        where: `tests/connectors/${id}.fixture.mjs`,
        text: 'missing synthetic fixture',
      });
    }
    text.split('\n').forEach((line, i) => {
      if (/status:\s*'stable'/.test(line) && !/verified/i.test(line)) {
        problems.push({ rule: RULES.stable, where: `server/connectors/${id}/index.mjs:${i + 1}`, text: line.trim() });
      }
    });
  }

  for (const f of files.filter(
    f =>
      /^(server|shared)\/[^_].*\.mjs$|^src\/.*\.(ts|tsx|mjs)$/.test(f) &&
      !/\.d\.ts$|^src\/main\.tsx$|^server\/connectors\/(?!lib\/)[^/]+\/(?!index)/.test(f),
  )) {
    const first = readFileSync(join(root, f), 'utf8')
      .split('\n')
      .find(line => !line.includes('SPDX-'));
    if (!/^(\/\/|\/\*)/.test(first ?? '')) {
      problems.push({ rule: RULES.header, where: f, text: (first ?? '').slice(0, 80) });
    }
  }

  for (const f of files.filter(f => /\.(mjs|js|cjs|ts|tsx|css|sh)$|^\.githooks\//.test(f))) {
    const top = readFileSync(join(root, f), 'utf8')
      .split('\n')
      .filter(line => !line.startsWith('#!'))
      .slice(0, 2)
      .join('\n');
    if (!/SPDX-FileCopyrightText: .+\n.*SPDX-License-Identifier: AGPL-3\.0-only/.test(top)) {
      problems.push({ rule: RULES.license, where: f, text: top.split('\n')[0].slice(0, 80) });
    }
  }

  scanLines(
    files.filter(f => /^(server|shared)\/.*\.mjs$/.test(f)),
    /from\s+['"](\.\.\/)+src\//,
    RULES.serverImports,
    problems,
  );

  const map = /^server\/ [\s\S]*?(?=^src\/ )/m.exec(readFileSync(join(root, 'AGENTS.md'), 'utf8'))?.[0] ?? '';
  const named = new Set(map.match(/[a-z][a-z0-9-]*/g));
  for (const f of files.filter(f => /^server\/(?!connectors\/|endpoints\/|lib\/).*\.mjs$/.test(f))) {
    if (!named.has(basename(f, '.mjs'))) problems.push({ rule: RULES.map, where: f, text: 'not on the map' });
  }

  // Everywhere.
  const code = files.filter(f => /\.(mjs|js|ts|tsx|css)$/.test(f) && !f.startsWith('scripts/check-conventions'));
  // TODO(area): text, or TODO(#123): text. FIXME isn't used: an open problem is a TODO with its reason.
  scanLines(code, /\b(TODO|FIXME)\b(?!\((#\d+|[a-z][a-z0-9-]*)\): \S)/, RULES.todo, problems);
  scanLines(
    files.filter(f => /^tests\//.test(f)),
    /\b(test|it|describe)\.only\(/,
    RULES.only,
    problems,
  );
  for (const r of regressions()) {
    problems.push({
      rule: RULES.text,
      where: r.file,
      text: `${r.count} pieces of interface text in code (at most ${r.allowed})`,
    });
  }
  for (const s of slack()) {
    problems.push({
      rule: RULES.textBaseline,
      where: s.file,
      text: `${s.count} pieces of interface text in code, but the baseline still allows ${s.allowed}`,
    });
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = check();
  if (problems.length) {
    const byRule = new Map();
    for (const p of problems) byRule.set(p.rule, [...(byRule.get(p.rule) || []), p]);
    console.error(`Convention check failed (${problems.length}):\n`);
    for (const [rule, list] of byRule) {
      console.error(`✗ [${rule.id}] ${rule.why}\n  Fix: ${rule.fix}`);
      for (const p of list.slice(0, 20)) console.error(`    ${p.where}  ${p.text}`);
      if (list.length > 20) console.error(`    … and ${list.length - 20} more`);
      console.error('');
    }
    console.error(
      'A reviewed exception can be marked with `convention: allow <rule>` on that line (explain why in the PR).',
    );
    process.exit(1);
  }
  console.log('Conventions check passed.');
}
