// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Builds the app: web, and the phone app's screens with VITE_APP=1.
import { readFileSync } from 'node:fs';

import { defineConfig } from 'vite';

const { version, repository } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
// The repository's web address, for the links to its docs: a fork that changes package.json links to itself.
const repositoryUrl = String(repository.url)
  .replace(/^git\+/, '')
  .replace(/\.git$/, '');

export default defineConfig({
  // The version shown in Settings → About and the repository the app links to, from package.json.
  define: { APP_VERSION: JSON.stringify(version), APP_REPOSITORY: JSON.stringify(repositoryUrl) },
  build: {
    // Fonts stay files: the server's content policy loads fonts from itself only, so an inlined one would be refused.
    assetsInlineLimit: file => (/\.woff2?$/.test(file) ? false : undefined),
    rolldownOptions: {
      // Libraries change rarely: in their own files they stay cached across app updates.
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'ui', test: /node_modules[\\/]@(radix-ui|floating-ui)[\\/]/ },
          ],
        },
      },
      onwarn(warning, warn) {
        // Radix ships "use client" directives for React Server Components; irrelevant in a client bundle.
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
        warn(warning);
      },
    },
  },
});
