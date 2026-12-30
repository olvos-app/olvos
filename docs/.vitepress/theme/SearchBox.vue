<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- VitePress's search window, with the usual starting points above its results (config.mjs puts it in its place). -->
<script setup>
import { withBase } from 'vitepress';
import VPLocalSearchBox from 'vitepress/dist/client/theme-default/components/VPLocalSearchBox.vue';
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue';

defineEmits(['close']);

const INSTALL = ['Install on your computer', '/deploy#your-computer'];
const SOURCES = ['Find a source', '/sources'];
const BACKUP = ['Back up your data', '/operations#backups'];
/** What people look for in words of their own, and the page that answers it. */
const STARTS = [
  [['install', 'setup', 'set up', 'docker', 'getting started'], INSTALL],
  [['bank', 'broker', 'source', 'connect'], SOURCES],
  [['backup', 'back up', 'restore'], BACKUP],
  [
    ['update', 'upgrade'],
    ['Update Olvos', '/operations#upgrades-and-rollback'],
  ],
];

const query = ref('');
const links = computed(() => {
  const text = query.value.trim().toLowerCase();
  if (!text) return [INSTALL, SOURCES, BACKUP];
  if (text.length < 3) return [];
  return STARTS.filter(([words]) => words.some(word => word.startsWith(text) || text.includes(word))).map(
    ([, link]) => link,
  );
});

const place = shallowRef();
onMounted(() => {
  const shell = document.querySelector('.VPLocalSearchBox .shell');
  const results = shell?.querySelector('.results');
  const input = shell?.querySelector('input');
  // VitePress's own markup, which an upgrade may change: search then works without the suggestions.
  if (!results || !input) return;
  // Before the results, so Tab reaches these first, as they are read.
  const box = document.createElement('div');
  results.before(box);
  place.value = box;
  const read = () => nextTick(() => (query.value = input.value));
  shell.addEventListener('input', read);
  shell.addEventListener('click', read); // its clear button
  read();
});
</script>

<template>
  <VPLocalSearchBox @close="$emit('close')" />
  <Teleport v-if="place" :to="place">
    <nav v-if="links.length" class="starts" aria-label="Suggested starting points">
      <p>Suggested starting points</p>
      <!-- Enter follows the link itself, not the result selected below. -->
      <a v-for="[name, link] in links" :key="link" :href="withBase(link)" @click="$emit('close')" @keydown.enter.stop>{{
        name
      }}</a>
    </nav>
  </Teleport>
</template>

<style scoped>
.starts {
  padding: 14px 24px 6px;
}
.starts p {
  color: var(--vp-c-text-2);
  font-size: 13px;
  line-height: 20px;
}
.starts a {
  display: flex;
  align-items: center;
  min-height: 44px;
  color: var(--vp-c-brand-1);
  font-size: 16px;
  font-weight: 650;
}
.starts a:hover {
  text-decoration: underline;
}
</style>
