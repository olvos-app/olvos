// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Preparing a release: the next version, the changelog cut, and the versions written across the repository agreeing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { anchorsOf, linksOf } from '../../scripts/check-links.mjs';
import { cutChangelog, nextVersion, notesOf } from '../../scripts/release.mjs';

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const SAMPLE = `# Changelog

## [Unreleased]

### Added

- A thing.

## [0.1.0] - 2026-01-01

The first.

[Unreleased]: https://example.com/r/compare/v0.1.0...HEAD
[0.1.0]: https://example.com/r/releases/tag/v0.1.0
`;

test('the next version steps up, and an explicit one must be higher', () => {
  assert.equal(nextVersion('0.1.9', 'patch'), '0.1.10');
  assert.equal(nextVersion('0.1.9', 'minor'), '0.2.0');
  assert.equal(nextVersion('0.1.9', 'major'), '1.0.0');
  assert.equal(nextVersion('0.1.9', '0.1.10'), '0.1.10');
  for (const wrong of ['0.1.9', '0.1.8', '0.0.99', 'soon', undefined, '1.0']) {
    assert.throws(() => nextVersion('0.1.9', wrong));
  }
});

test('a release takes what Unreleased held and leaves it empty', () => {
  const cut = cutChangelog(SAMPLE, {
    version: '0.2.0',
    previous: '0.1.0',
    date: '2026-02-03',
    repository: 'https://example.com/r',
  });
  assert.equal(notesOf(cut, 'Unreleased'), '');
  assert.equal(notesOf(cut, '0.2.0'), '### Added\n\n- A thing.');
  assert.equal(notesOf(cut, '0.1.0'), 'The first.');
  assert.match(cut, /## \[0\.2\.0\] - 2026-02-03/);
  assert.match(
    cut,
    /\[Unreleased\]: https:\/\/example\.com\/r\/compare\/v0\.2\.0\.\.\.HEAD\n\[0\.2\.0\]: .*v0\.1\.0\.\.\.v0\.2\.0/,
  );
  // Nothing new to release, or a version already written, is refused.
  assert.throws(() => cutChangelog(cut, { version: '0.3.0', previous: '0.2.0' }), /Nothing is written/);
  assert.throws(() => cutChangelog(SAMPLE, { version: '0.1.0', previous: '0.0.9' }), /already has/);
});

test('the version is the same everywhere it is written, and the changelog has its notes', () => {
  const { version } = JSON.parse(read('package.json'));
  for (const file of ['package-lock.json', 'mobile/package.json', 'mobile/package-lock.json']) {
    assert.equal(JSON.parse(read(file)).version, version, file);
  }
  assert.ok(read('mobile/android/app/build.gradle').includes(`versionName "${version}"`));
  assert.ok(read('mobile/ios/App/App.xcodeproj/project.pbxproj').includes(`MARKETING_VERSION = ${version};`));
  assert.ok(notesOf(read('CHANGELOG.md'), version));
});

test('links and anchors are read as GitHub reads them, and code is left alone', () => {
  const page =
    '# One & two\n\n## `npm` run, *now*\n\n## Same\n\n## Same\n\n```md\n## Not a heading\n[no](gone.md)\n```\n';
  assert.deepEqual([...anchorsOf(page)], ['one--two', 'npm-run-now', 'same', 'same-1']);
  assert.deepEqual(linksOf(page), []);
  assert.deepEqual(linksOf('[a](b.md#c) `[x](y)` <img src="d.png">\n\n[e]: f.md'), ['b.md#c', 'f.md', 'd.png']);
});
