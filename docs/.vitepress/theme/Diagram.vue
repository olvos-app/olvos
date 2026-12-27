<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- A Mermaid diagram from a page's own source, drawn in the reader's theme. Its library loads only on a page with one;
     until then, and if it can't be drawn, the source shows. -->
<script setup>
import { useData } from 'vitepress';
import { onMounted, ref, watch } from 'vue';

const props = defineProps({ source: { type: String, required: true } });
const { isDark } = useData();
const text = decodeURIComponent(props.source);
const drawn = ref('');

async function draw() {
  try {
    const { default: mermaid } = await import('mermaid');
    await document.fonts.ready; // boxes are sized to the text as it will look
    mermaid.initialize({
      startOnLoad: false,
      flowchart: { useMaxWidth: true, nodeSpacing: 28, rankSpacing: 44 },
      theme: 'base',
      fontFamily: '"Manrope Variable", system-ui, sans-serif',
      themeVariables: isDark.value
        ? {
            darkMode: true,
            primaryColor: '#2a2d1f',
            primaryTextColor: '#f0f0ea',
            primaryBorderColor: '#6f7d3a',
            lineColor: '#a9aca1',
            clusterBkg: '#1a1a17',
            clusterBorder: '#3a3a34',
            edgeLabelBackground: '#161614',
          }
        : {
            primaryColor: '#eef1e2',
            primaryTextColor: '#1a1c17',
            primaryBorderColor: '#8a9a4a',
            lineColor: '#5b5f55',
            clusterBkg: '#fafaf6',
            clusterBorder: '#dcdcd2',
            edgeLabelBackground: '#ffffff',
          },
    });
    const { svg } = await mermaid.render(`diagram-${Math.random().toString(36).slice(2)}`, text);
    drawn.value = svg;
  } catch {
    drawn.value = '';
  }
}
onMounted(draw);
watch(isDark, draw);
</script>

<template>
  <div v-if="drawn" class="diagram" role="region" aria-label="Architecture diagram" tabindex="0" v-html="drawn"></div>
  <pre v-else class="diagram" tabindex="0"><code>{{ text }}</code></pre>
</template>

<style>
.diagram {
  margin: 24px 0;
  overflow-x: auto;
}
/* The library sizes each box with its own text styles, so the page's must not reach inside. */
.vp-doc .diagram svg p {
  margin: 0;
  line-height: 1.5;
}
.diagram svg {
  display: block;
  min-width: 560px;
  height: auto;
  margin: 0 auto;
}
</style>
