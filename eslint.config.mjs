// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist',
      'node_modules',
      'data',
      'private',
      'docs/bank-return',
      'docs/node_modules',
      'docs/.vitepress/dist',
      'docs/.vitepress/cache',
      '.claude',
      'mobile/www',
      'mobile/android',
      'mobile/ios',
      'mobile/node_modules',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx,mjs}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    // TODO(react): turn on react-hooks' React Compiler rules (purity, set-state-in-effect) once data loading goes
    // through useRead everywhere; today's hand-written fetch effects would fail them.
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' },
  },
  {
    files: ['demo/**/*.{mjs,ts}'],
    languageOptions: { globals: { ...globals.browser, Buffer: 'readonly' } },
  },
  {
    files: ['server/**/*.mjs', 'shared/**/*.mjs', 'scripts/**/*.mjs', 'tests/**/*.{mjs,ts}', '*.{mjs,ts}'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    plugins: { 'simple-import-sort': simpleImportSort },
    rules: {
      // Imports in a fixed order (packages, then the project's own, nearest last), sorted by `npm run fix`.
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
      // Braces on every body that spans more than one line.
      curly: ['error', 'multi-line', 'consistent'],
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      'no-unused-vars': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      // House rules (docs/code-guidelines.md). Formatting itself is Prettier's job.
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      'object-shorthand': 'error',
      'prefer-template': 'error',
      'no-param-reassign': ['error', { props: false }],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'axios', message: 'Browser: use src/lib/api.ts. Connectors: use createHttp() from the SDK.' },
            { name: 'node-fetch', message: 'Node has fetch built in; connectors use createHttp().' },
            { name: 'moment', message: 'Dates: shared/core/period.mjs and Intl.' },
            { name: 'lodash', message: 'Use the standard library.' },
            { name: 'react-icons', message: 'Icons come from lucide-react only.' },
          ],
          patterns: [
            {
              group: ['@heroicons/*', '@fortawesome/*', '@mui/*', '@chakra-ui/*'],
              message: 'Icons: lucide-react. Components: src/components/ui/ui.tsx and Radix.',
            },
          ],
        },
      ],
    },
  },
  {
    // Command-line tools and tests talk to the terminal; the server logs through its logger (server/operations/log.mjs).
    files: ['scripts/**', 'tests/**', 'server/cli.mjs', 'server/index.mjs'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },
);
