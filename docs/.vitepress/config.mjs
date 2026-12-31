// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The website: a front page (theme/Landing.vue) and the pages in docs/, which stay plain Markdown so they read the same
// on GitHub. Published to GitHub Pages by .github/workflows/docs.yml.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

import { defineConfig } from 'vitepress';

const docs = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(docs, '..');
const REPOSITORY = 'https://github.com/olvos-app/olvos';
/** Where the site is published. A new address changes here, and in the repository's Pages settings. */
const SITE = 'https://olvos.app/';
const BASE = new URL(SITE).pathname;

const page = (text, link) => ({ text, link: `/${link}` });
const onGitHub = (text, file) => ({ text, link: `${REPOSITORY}/blob/main/${file}` });

/** A Mermaid fence, which GitHub draws by itself, becomes the component that draws it here (theme/Diagram.vue). */
function diagrams(md) {
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, i, options, env, self) =>
    tokens[i].info.trim() === 'mermaid'
      ? `<Diagram source="${encodeURIComponent(tokens[i].content)}" />`
      : fence(tokens, i, options, env, self);
}

/** A link out of docs/ (../SECURITY.md) opens the file on GitHub: the site holds only these pages. */
function linksOut(md) {
  const open = md.renderer.rules.link_open ?? ((tokens, i, options, _, self) => self.renderToken(tokens, i, options));
  md.renderer.rules.link_open = (tokens, i, options, env, self) => {
    const [path, anchor] = (tokens[i].attrGet('href') ?? '').split('#');
    if (path.startsWith('..') && env.path) {
      const target = resolve(dirname(env.path), path);
      if (relative(docs, target).startsWith('..') && existsSync(target)) {
        tokens[i].attrSet('href', `${REPOSITORY}/blob/main/${relative(root, target)}${anchor ? `#${anchor}` : ''}`);
      }
    }
    return open(tokens, i, options, env, self);
  };
}

/** From this many columns, a table on a phone is a list: each row a block, each cell beside its column's name. */
const COLUMNS_TO_STACK = 4;
const ROLES = {
  thead_open: 'rowgroup',
  tbody_open: 'rowgroup',
  tr_open: 'row',
  th_open: 'columnheader',
  td_open: 'cell',
};

/** Wide tables scroll inside a box of their own, which can be reached and scrolled with the keyboard. */
function wideTables(md) {
  md.core.ruler.push('stacked', ({ tokens }) => {
    let names = [];
    let table;
    let column = 0;
    tokens.forEach((token, at) => {
      if (token.type === 'table_open') [table, names] = [token, []];
      if (token.type === 'tr_open') column = 0;
      if (token.type === 'th_open') names.push(tokens[at + 1].content.replace(/[*`]/g, ''));
      if (token.type === 'td_open') token.attrSet('data-label', names[column++]);
      if (token.type === 'thead_close') table.meta = { stacks: names.length >= COLUMNS_TO_STACK };
    });
    // Shown as blocks, a table stops being one to a screen reader unless its parts say what they are.
    let stacks = false;
    for (const token of tokens) {
      if (token.type === 'table_open') stacks = token.meta.stacks;
      if (stacks && ROLES[token.type]) token.attrSet('role', ROLES[token.type]);
    }
  });
  md.renderer.rules.table_open = (tokens, i) => {
    const number = tokens.slice(0, i + 1).filter(token => token.type === 'table_open').length;
    const [box, role] = tokens[i].meta.stacks ? ['table-scroll stacks', ' role="table"'] : ['table-scroll', ''];
    return `<div class="${box}" role="region" aria-label="Table ${number}" tabindex="0"><table${role}>\n`;
  };
  md.renderer.rules.table_close = () => '</table></div>\n';
}

/** Code in a sentence shows as written: without `v-pre`, Vue would read `{{name}}` as its own. */
function plainCode(md) {
  const code = md.renderer.rules.code_inline;
  md.renderer.rules.code_inline = (tokens, i, ...rest) => {
    tokens[i].attrSet('v-pre', '');
    return code(tokens, i, ...rest);
  };
}

/** A checklist's `[ ]` shows as an empty box. */
function checklists(md) {
  md.core.ruler.push('checklists', ({ tokens }) => {
    tokens.forEach(({ type, children }, at) => {
      if (type === 'inline' && children[0]?.content.startsWith('[ ] ')) {
        children[0].content = children[0].content.replace('[ ]', '☐');
        tokens[at - 2]?.attrJoin('class', 'to-check'); // the item: list_item_open, paragraph_open, then this text
      }
    });
  });
}

/** The sources page can be searched: its field goes above the first table (theme/SourceFinder.vue). */
function sourceFinder(md) {
  md.core.ruler.push('source-finder', ({ tokens, env, Token }) => {
    if (env.relativePath !== 'sources.md') return;
    const field = new Token('html_block', '', 0);
    field.content = '<SourceFinder />\n';
    tokens.splice(
      tokens.findIndex(token => token.type === 'heading_open' && token.tag === 'h2'),
      0,
      field,
    );
  });
}

/** What a page says it is about, for searches and shared links: the start of its first paragraph, as plain text. */
function summary(file) {
  const paragraphs = readFileSync(join(docs, file), 'utf8').split(/\n\s*\n/);
  const first = paragraphs.find(text => /^[\p{L}*[]/u.test(text.trim())) ?? '';
  const plain = first
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 200) return plain;
  const whole = plain.slice(0, 200).match(/^.*[.!?](?=\s)/)?.[0];
  return whole ?? `${plain.slice(0, 197).replace(/\s\S*$/, '')}…`;
}

export default defineConfig({
  title: 'Olvos',
  description: 'Self-hosted personal finance: everything you own and owe, and why it changed.',
  lang: 'en',
  base: BASE,
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: ['bank-return/**', 'node_modules/**'],
  sitemap: { hostname: SITE },
  head: [
    ['link', { rel: 'icon', href: `${BASE}olvos-mark.svg`, type: 'image/svg+xml' }],
    ['meta', { property: 'og:site_name', content: 'Olvos' }],
    ['meta', { property: 'og:image', content: `${SITE}olvos-social.png` }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
  ],
  transformPageData(pageData) {
    pageData.description ||= summary(pageData.relativePath);
  },
  // A shared link names its own page, not the front page.
  transformHead({ pageData, title, description }) {
    if (pageData.isNotFound) return [];
    const address = SITE + pageData.relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '');
    const front = pageData.relativePath === 'index.md';
    return [
      ['link', { rel: 'canonical', href: address }],
      ['meta', { property: 'og:type', content: front ? 'website' : 'article' }],
      ['meta', { property: 'og:title', content: front ? 'Olvos: know what you have, and why it changed' : title }],
      ['meta', { property: 'og:description', content: description }],
      ['meta', { property: 'og:url', content: address }],
    ];
  },
  markdown: {
    // Colours that stay readable on the page's cream and on black.
    theme: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
    config: md => {
      linksOut(md);
      diagrams(md);
      wideTables(md);
      sourceFinder(md);
      plainCode(md);
      checklists(md);
    },
    // Headings get the anchors GitHub gives them, so one link works in both places.
    anchor: {
      slugify: text =>
        text
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s_-]/gu, '')
          .replace(/\s/g, '-'),
    },
  },
  // The logos live in docs/brand/ once, for the README and for this site.
  vite: {
    publicDir: 'brand',
    resolve: {
      alias: [
        {
          find: /^\.\/VPLocalSearchBox\.vue$/,
          replacement: fileURLToPath(new URL('./theme/SearchBox.vue', import.meta.url)),
        },
      ],
    },
  },
  themeConfig: {
    logo: '/olvos-mark.svg',
    search: { provider: 'local', options: { detailedView: true } },
    sidebarMenuLabel: 'All docs',
    outline: { level: [2, 3], label: 'Page sections' },
    nav: [
      page('Docs', 'deploy'),
      page('Sources', 'sources'),
      page('Security', 'security-model'),
      // Outside VitePress's own pages, so it needs a target or the router would look for a page.
      { text: 'Live demo', link: '/demo/', target: '_self' },
    ],
    sidebar: [
      {
        text: 'Get started',
        items: [
          page('Install', 'deploy'),
          page('Configuration', 'self-hosting'),
          page('Operations', 'operations'),
          page('Sources', 'sources'),
          page('Phone app', 'phone-app'),
          page('Known limits', 'known-limits'),
          page('About', 'about'),
        ],
      },
      {
        text: 'Your data',
        items: [
          page('Data export', 'data-export'),
          page('REST API', 'api'),
          page('Investment data', 'investment-data'),
          page('Notice', 'legal'),
        ],
      },
      {
        text: 'Security & privacy',
        items: [
          onGitHub('Security policy', 'SECURITY.md'),
          page('Security model', 'security-model'),
          page('Outside services', 'outside-services'),
          page('Threat model', 'threat-model'),
          page('Beneficiaries', 'beneficiaries'),
        ],
      },
      {
        text: 'Build on Olvos',
        items: [
          onGitHub('Contributing', 'CONTRIBUTING.md'),
          page('Architecture', 'architecture'),
          page('Extending', 'extending'),
          page('Connectors', 'connectors'),
          page('Code guidelines', 'code-guidelines'),
          page('Design guidelines', 'design-guidelines'),
        ],
      },
    ],
    editLink: { pattern: `${REPOSITORY}/edit/main/docs/:path`, text: 'Edit this page on GitHub' },
    socialLinks: [{ icon: 'github', link: REPOSITORY }],
    footer: {
      message: 'Free software under the GNU AGPL-3.0. Not financial advice.',
      copyright: 'Copyright © 2026 The Olvos Authors',
    },
  },
});
