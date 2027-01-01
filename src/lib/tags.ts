// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tags as people type them in one field.

/**
 * The tags in a field, split at the comma of any keyboard, Chinese and Arabic ones too. A tag saved with such a comma
 * in it stays one tag.
 */
export const tagsIn = (text: string, saved: readonly string[] = []) =>
  text
    .split(',')
    .flatMap(part => (saved.includes(part.trim()) ? part : part.split(/[，、،]/)))
    .map(tag => tag.trim())
    .filter(Boolean);
