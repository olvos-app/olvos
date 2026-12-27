#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Prepares a release: `npm run release -- minor` (or patch, major, x.y.z) sets the version everywhere it is written and
// turns the changelog's Unreleased section into that version. Commit and push it; once CI passes on main, the Release
// workflow makes the tag, the GitHub release and the image. `--notes x.y.z` prints a version's notes for that workflow.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/** The version after `current`: a named step, or an explicit x.y.z that must be higher. */
export function nextVersion(current, step) {
  const now = VERSION.exec(current).slice(1).map(Number);
  if (step === 'major') return `${now[0] + 1}.0.0`;
  if (step === 'minor') return `${now[0]}.${now[1] + 1}.0`;
  if (step === 'patch') return `${now[0]}.${now[1]}.${now[2] + 1}`;
  const wanted = VERSION.exec(step ?? '')
    ?.slice(1)
    .map(Number);
  if (!wanted) throw Error('Say patch, minor, major or a version such as 0.2.0.');
  const first = wanted.findIndex((part, i) => part !== now[i]);
  if (first < 0 || wanted[first] < now[first]) throw Error(`${step} is not higher than ${current}.`);
  return step;
}

/** One version's notes, without its heading; null when the changelog doesn't have it. */
export function notesOf(changelog, version) {
  const start = changelog.indexOf(`\n## [${version}]`);
  if (start < 0) return null;
  const body = changelog.indexOf('\n', start + 1);
  const end = changelog.slice(body).search(/\n## \[|\n\[[^\]]+\]: /);
  return changelog.slice(body, end < 0 ? undefined : body + end).trim();
}

/** The changelog with Unreleased's entries under `version`, an empty Unreleased above it, and the links to match. */
export function cutChangelog(changelog, { version, previous, date, repository }) {
  if (notesOf(changelog, version) !== null) throw Error(`The changelog already has ${version}.`);
  if (!notesOf(changelog, 'Unreleased')) throw Error('Nothing is written under Unreleased in CHANGELOG.md.');
  return changelog
    .replace('\n## [Unreleased]\n', `\n## [Unreleased]\n\n## [${version}] - ${date}\n`)
    .replace(
      /\n\[Unreleased\]: .*\n/,
      `\n[Unreleased]: ${repository}/compare/v${version}...HEAD\n[${version}]: ${repository}/compare/v${previous}...v${version}\n`,
    );
}

/** Every file that writes the version, and how. A build number goes up by one, as the app stores require. */
const FILES = [
  ['package.json', (text, v) => text.replace(/"version": "[^"]+"/, `"version": "${v}"`)],
  ['mobile/package.json', (text, v) => text.replace(/"version": "[^"]+"/, `"version": "${v}"`)],
  ['package-lock.json', lock],
  ['mobile/package-lock.json', lock],
  [
    'mobile/android/app/build.gradle',
    (text, v) =>
      text
        .replace(/versionName "[^"]+"/, `versionName "${v}"`)
        .replace(/versionCode (\d+)/, (_, n) => `versionCode ${Number(n) + 1}`),
  ],
  [
    'mobile/ios/App/App.xcodeproj/project.pbxproj',
    (text, v) =>
      text
        .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${v};`)
        .replace(/CURRENT_PROJECT_VERSION = (\d+);/g, (_, n) => `CURRENT_PROJECT_VERSION = ${Number(n) + 1};`),
  ],
];
/** A lock file names its own package twice: at the top, and as the package at "". */
function lock(text, version) {
  const parsed = JSON.parse(text);
  parsed.version = version;
  parsed.packages[''].version = version;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(fileURLToPath(import.meta.url), '../..');
  const read = file => readFileSync(join(root, file), 'utf8');
  const { version: current, repository } = JSON.parse(read('package.json'));
  try {
    if (process.argv[2] === '--notes') {
      const notes = notesOf(read('CHANGELOG.md'), process.argv[3] ?? current);
      if (!notes) throw Error(`CHANGELOG.md has no notes for ${process.argv[3] ?? current}.`);
      console.log(notes);
    } else {
      const version = nextVersion(current, process.argv[2]);
      const changelog = cutChangelog(read('CHANGELOG.md'), {
        version,
        previous: current,
        date: new Date().toISOString().slice(0, 10),
        repository: repository.url.replace(/^git\+|\.git$/g, ''),
      });
      const changed = FILES.map(([file, change]) => [file, read(file), change(read(file), version)]);
      const missed = changed.find(([, before, after]) => before === after);
      if (missed) throw Error(`${missed[0]} doesn't write the version as expected, so nothing was changed.`);
      for (const [file, , after] of changed) writeFileSync(join(root, file), after);
      writeFileSync(join(root, 'CHANGELOG.md'), changelog);
      console.log(`Olvos ${version} is ready. Check the changes, then:
  git commit -am "chore(release): ${version}" && git push
Once CI passes on main, the tag, the GitHub release and the image are made for you.`);
    }
  } catch (error) {
    console.error(`✗ ${error.message}`);
    process.exit(1);
  }
}
