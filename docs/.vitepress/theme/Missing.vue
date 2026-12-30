<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The page for an address that isn't here: search, or one of the usual places. -->
<script setup>
import { Search } from '@lucide/vue';
import { withBase } from 'vitepress';

const PLACES = [
  ['Install Olvos', '/deploy'],
  ['Browse sources', '/sources'],
  ['Front page', '/'],
];
const search = () => document.querySelector('.VPNavBarSearchButton, .DocSearch-Button')?.click();
</script>

<template>
  <main class="missing">
    <p class="code">404</p>
    <h1>That page isn’t here</h1>
    <p>Try searching the docs, or start with one of these.</p>
    <button type="button" @click="search"><Search :size="18" aria-hidden="true" />Search the docs</button>
    <nav aria-label="Places to start">
      <a v-for="[name, link] in PLACES" :key="link" :href="withBase(link)">{{ name }}</a>
    </nav>
  </main>
</template>

<style scoped>
.missing {
  max-width: 528px;
  margin: 0 auto;
  padding: clamp(48px, 10vh, 120px) 24px 96px;
}
.code {
  color: var(--vp-c-brand-1);
  font-size: 48px;
  font-weight: 700;
  line-height: 1;
}
h1 {
  margin: 16px 0 8px;
  font-size: 30px;
  font-weight: 700;
  line-height: 1.2;
}
button {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  margin: 24px 0 12px;
  padding: 0 20px;
  border-radius: 10px;
  background: #f2bf2a;
  color: #1b2010;
  font-weight: 700;
}
button:hover {
  background: #ffd252;
}
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0 24px;
}
nav a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--vp-c-brand-1);
  font-weight: 650;
}
nav a:hover {
  text-decoration: underline;
}
</style>
