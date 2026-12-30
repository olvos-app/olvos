<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Narrows the tables of the sources page (docs/sources.md) by name, place and kind. The tables stay the only list. -->
<script setup>
import { onMounted, ref, watch } from 'vue';

const KINDS = [
  ['', 'All'],
  ['bank', 'Banks'],
  ['broker', 'Brokers'],
  ['crypto', 'Crypto'],
];
/** By the heading over the table; the services table holds both, and says which in each name. */
const kindOf = (section, name) =>
  section === 'crypto' ? 'crypto' : section === 'banks' || name.startsWith('Banks') ? 'bank' : 'broker';

const text = ref('');
const kind = ref('');
const found = ref(null);
const box = ref();
let sections = [];

onMounted(() => {
  sections = [...box.value.parentElement.querySelectorAll('h2')].map(heading => {
    const table = heading.nextElementSibling;
    const rows = [...table.querySelectorAll('tbody tr')].map(row => {
      const [name, , where] = [...row.cells].map(cell => cell.textContent.trim());
      return { row, words: `${name} ${where}`.toLowerCase(), kind: kindOf(heading.id, name) };
    });
    return { heading, table, rows };
  });
});

watch([text, kind], () => {
  const wanted = text.value.trim().toLowerCase();
  found.value = 0;
  for (const { heading, table, rows } of sections) {
    let shown = 0;
    for (const each of rows) {
      each.row.hidden = !(each.words.includes(wanted) && (!kind.value || kind.value === each.kind));
      if (!each.row.hidden) shown += 1;
    }
    heading.hidden = table.hidden = !shown;
    found.value += shown;
  }
});
</script>

<template>
  <div ref="box" class="finder">
    <label for="find-source">Find a source</label>
    <input id="find-source" v-model="text" type="search" placeholder="Name or place" autocomplete="off" />
    <div class="kinds" role="group" aria-label="Kind of source">
      <button v-for="[id, name] in KINDS" :key="id" type="button" :aria-pressed="kind === id" @click="kind = id">
        {{ name }}
      </button>
    </div>
    <p role="status">
      <template v-if="found === 0"
        >No source matches this. Banks connect through a service for a whole region, so try “Europe” or “United States”.
        You can also import a file or add an account by hand.</template
      >
      <template v-else-if="found">{{ found }} {{ found === 1 ? 'source' : 'sources' }}</template>
    </p>
  </div>
</template>

<style scoped>
.finder {
  margin: 24px 0 0;
  padding: 20px;
  border-radius: 14px;
  background: var(--vp-c-bg-soft);
}
label {
  display: block;
  margin-bottom: 8px;
  font-weight: 650;
}
input {
  width: 100%;
  height: 48px;
  padding: 0 14px;
  border: 1px solid var(--vp-c-text-3);
  border-radius: 10px;
  background: var(--vp-c-bg);
  font-size: 16px;
}
.kinds {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
button {
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  font-size: 15px;
  font-weight: 600;
}
button[aria-pressed='true'] {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}
.finder p {
  margin: 12px 0 0;
  font-size: 15px;
  line-height: 1.5;
}
.finder p:empty {
  display: none;
}
</style>
