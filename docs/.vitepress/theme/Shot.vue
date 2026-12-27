<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- A picture of the app in the reader's own theme. Lazy, so the one not shown is never downloaded. -->
<script setup>
defineProps({
  name: { type: String, required: true },
  alt: { type: String, required: true },
  width: { type: Number, default: undefined },
  height: { type: Number, default: undefined },
  /** Has a second picture taken at a phone's width, so its text stays readable there. */
  small: Boolean,
});

const files = import.meta.glob('./shots/*.webp', { eager: true, import: 'default', query: '?url' });
</script>

<template>
  <picture v-for="theme in ['light', 'dark']" :key="theme" :class="`on-${theme}`">
    <source v-if="small" media="(max-width: 640px)" :srcset="files[`./shots/${name}-small-${theme}.webp`]" />
    <img
      class="shot"
      :src="files[`./shots/${name}-${theme}.webp`]"
      :alt="alt"
      :width="width"
      :height="height"
      loading="lazy"
    />
  </picture>
</template>

<style>
picture {
  display: block;
}
.shot {
  display: block;
  width: 100%;
  height: auto;
}
picture.on-dark,
.dark picture.on-light {
  display: none;
}
.dark picture.on-dark {
  display: block;
}
</style>
