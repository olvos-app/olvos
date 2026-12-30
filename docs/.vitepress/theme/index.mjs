// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// VitePress's own theme in Olvos's colours, plus the front page. The typeface is served with the site, so it asks
// nobody else for anything.
import '@fontsource-variable/manrope/wght.css';
import './olvos.css';

import theme from 'vitepress/theme-without-fonts';

import Diagram from './Diagram.vue';
import Landing from './Landing.vue';
import Layout from './Layout.vue';
import SourceFinder from './SourceFinder.vue';

export default {
  extends: theme,
  Layout,
  enhanceApp({ app }) {
    // Named after the `layout` in index.md, which is how VitePress finds it.
    app.component('landing', Landing);
    app.component('Diagram', Diagram);
    app.component('SourceFinder', SourceFinder);
  },
};
