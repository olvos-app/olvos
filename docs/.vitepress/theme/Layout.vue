<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- VitePress's layout, with a page of its own for an address that isn't here. -->
<script setup>
import theme from 'vitepress/theme-without-fonts';
import { onMounted } from 'vue';

import Missing from './Missing.vue';

// Beside "All docs", a second menu button: each says which menu it opens. The theme has no setting for this one.
onMounted(() => document.querySelector('.VPNavBarHamburger')?.setAttribute('aria-label', 'Website navigation'));
</script>

<template>
  <theme.Layout>
    <template #not-found><Missing /></template>
  </theme.Layout>
</template>
