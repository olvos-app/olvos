// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A transaction's tags: the ones a person gave it (`tags`) and the ones its rules give it (`ruleTags`, kept apart so
// that removing a rule removes its tag and editing a transaction never loses one). Every reader uses tagsOf.

const clean = list => (Array.isArray(list) ? list.filter(tag => typeof tag === 'string' && tag.trim()) : []);

/** Both kinds of tag, once each (case-insensitive), the person's own first. */
export function tagsOf(t) {
  const seen = new Set();
  const out = [];
  for (const tag of [...clean(t?.tags), ...clean(t?.ruleTags)]) {
    const key = tag.trim().toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag.trim());
  }
  return out;
}
