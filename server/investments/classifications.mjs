// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Revision-checked custom holding classifications and validated identity assignments.
import { createHash } from 'node:crypto';

import { CLASSIFICATION_COLOURS } from '../../shared/investments/classifications.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';

export const CLASSIFICATIONS_KEY = kept('classifications-v1', 'classifications', holds('classifications', 'id'));
export const CLASSIFICATION_TARGET_PREFIX = 'allocation-classification:';
export const emptyClassifications = () => ({ version: 1, classifications: [], assignments: {} });
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const safeKey = key =>
  typeof key === 'string' &&
  key.length > 0 &&
  key.length <= 1200 &&
  !['__proto__', 'constructor', 'prototype'].includes(key);
const validId = id => safeKey(id) && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !['unassigned', 'assetClass'].includes(id);
const validName = name =>
  typeof name === 'string' &&
  name.trim().length > 0 &&
  name.length <= 80 &&
  [...name].every(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127);
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export function validateClassifications(data) {
  if (
    !object(data) ||
    data.version !== 1 ||
    !Array.isArray(data.classifications) ||
    data.classifications.length > 20 ||
    !object(data.assignments)
  ) {
    throw fail('Use at most 20 classifications.');
  }
  if (Object.keys(data.assignments).length > 5000 || Buffer.byteLength(JSON.stringify(data)) > 8000000) {
    throw fail('Classification assignments exceed the supported size.');
  }
  const ids = new Map();
  const names = new Set();
  for (const classification of data.classifications) {
    if (
      !object(classification) ||
      !validId(classification.id) ||
      !validName(classification.name) ||
      ids.has(classification.id) ||
      names.has(classification.name.trim().toLowerCase())
    ) {
      throw fail('Use unique classification names of 1–80 characters and valid identities.');
    }
    if (!Array.isArray(classification.groups) || classification.groups.length > 30) {
      throw fail('Use at most 30 groups per classification.');
    }
    const groups = new Set();
    const groupNames = new Set();
    for (const group of classification.groups) {
      if (
        !object(group) ||
        !validId(group.id) ||
        !validName(group.name) ||
        group.name.trim().toLowerCase() === 'unassigned' ||
        groups.has(group.id) ||
        groupNames.has(group.name.trim().toLowerCase()) ||
        !CLASSIFICATION_COLOURS.includes(group.colour)
      ) {
        throw fail('Use unique group names of 1–80 characters and a listed colour token.');
      }
      groups.add(group.id);
      groupNames.add(group.name.trim().toLowerCase());
    }
    ids.set(classification.id, groups);
    names.add(classification.name.trim().toLowerCase());
  }
  for (const [key, assignments] of Object.entries(data.assignments)) {
    if (!safeKey(key) || !object(assignments) || Object.keys(assignments).length > 20) {
      throw fail('Invalid holding identity or assignments.');
    }
    for (const [id, group] of Object.entries(assignments)) {
      if (!ids.get(id)?.has(group)) throw fail('Choose an existing classification and group.');
    }
  }
  return data;
}

export function createClassifications(store) {
  const read = () => store.cache.get(CLASSIFICATIONS_KEY) || emptyClassifications();
  const get = () => {
    const data = read();
    return { ...data, revision: digest(data) };
  };
  function save({ version, classifications, assignments, expectedRevision }) {
    if (expectedRevision !== digest(read())) {
      throw fail('Classifications changed. Reload before saving.', 409);
    }
    const next = validateClassifications({ version, classifications, assignments });
    for (const classification of read().classifications) {
      const kept = next.classifications.find(item => item.id === classification.id);
      const groups = new Set(['unassigned', ...(kept?.groups ?? []).map(group => group.id)]);
      for (const { person, value } of store.cache.copies(`${CLASSIFICATION_TARGET_PREFIX}${classification.id}`)) {
        // The mix it moves to counts too: a group that is still a target later can't go either.
        const targets = Object.keys({ ...value.targets, ...value.glide?.targets });
        if (!targets.length || (kept && targets.every(id => groups.has(id)))) continue;
        throw fail(
          person
            ? 'Someone else in the household has allocation targets on this. Ask them to clear those first.'
            : 'Clear this classification’s allocation targets before removing its targeted groups.',
        );
      }
    }
    store.transaction(() => {
      for (const classification of read().classifications) {
        if (!next.classifications.some(item => item.id === classification.id)) {
          store.cache.removeForEveryone(`${CLASSIFICATION_TARGET_PREFIX}${classification.id}`);
        }
      }
      store.cache.put(CLASSIFICATIONS_KEY, next);
    });
    return get();
  }
  return { get, save };
}
