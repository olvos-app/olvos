// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved allocation targets: percentages per asset class, per group of a classification, or per holding, adding up to
// 100. Calculations are in shared/investments/allocation.mjs.
import { dateValid } from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { ASSET_CLASSES } from '../../shared/investments/assets.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept, orNone } from '../lib/kept.mjs';
import { CLASSIFICATION_TARGET_PREFIX, CLASSIFICATIONS_KEY } from './classifications.mjs';

const isTargets = v => isObject(v) && isObject(v.targets) && orNone(v.glide, g => isObject(g) && isObject(g.targets));
const KEY = kept('allocation', 'targets', isTargets);
/** Targets per holding, keyed by the combined holding's key (the client lists the holdings; keys are only checked). */
export const HOLDING_TARGETS_KEY = kept('allocation-holding', 'targets', isTargets);
kept(CLASSIFICATION_TARGET_PREFIX, 'targets', isTargets, { prefix: true });
const HOLDING_ID = /^[^\p{Cc}]{1,120}$/u;
const MAX_HOLDINGS = 200;

/**
 * Saved targets, checked. An optional `glide` moves them gradually to `glide.targets` by `glide.until` (shared/allocation
 * `targetsOn`); `today`, when saving, starts it today and wants an end in the future. A restore checks dates only.
 */
export function validateAllocation(
  { targets, dimension = 'assetClass', glide },
  classifications = [],
  { today = null } = {},
) {
  const clean = checkTargets(targets, dimension, classifications);
  const out = dimension === 'assetClass' ? { targets: clean } : { dimension, targets: clean };
  if (glide === undefined || glide === null) return out;
  if (!Object.keys(clean).length) throw fail('Set the targets for now before a mix to move to.');
  if (typeof glide !== 'object' || Array.isArray(glide)) throw fail('Enter the mix to move to.');
  const from = today ?? glide.from;
  if (!dateValid(from) || !dateValid(glide.until)) throw fail('Choose the year to move the mix by.');
  if (glide.until <= from) throw fail('Choose a year after this one to move the mix by.');
  if (Number(glide.until.slice(0, 4)) - Number(from.slice(0, 4)) > 60) throw fail('Choose a year within 60 years.');
  const end = checkTargets(glide.targets, dimension, classifications);
  if (!Object.keys(end).length) throw fail('Enter the mix to move to.');
  return { ...out, glide: { from, until: glide.until, targets: end } };
}

function checkTargets(targets, dimension, classifications) {
  const holding = dimension === 'holding';
  const classification = classifications.find(item => item.id === dimension);
  if (dimension !== 'assetClass' && !holding && !classification) throw fail('Choose an existing classification.');
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)) throw fail('Enter allocation targets.');
  if (holding && Object.keys(targets).length > MAX_HOLDINGS) {
    throw fail(`Set targets for up to ${MAX_HOLDINGS} holdings.`);
  }
  const allowed = holding
    ? null
    : dimension === 'assetClass'
      ? Object.keys(ASSET_CLASSES)
      : [...classification.groups.map(group => group.id), 'unassigned'];
  const clean = {};
  for (const [key, value] of Object.entries(targets)) {
    if (allowed ? !allowed.includes(key) : !HOLDING_ID.test(key)) {
      throw fail(
        holding
          ? 'Choose one of your holdings.'
          : dimension === 'assetClass'
            ? 'Choose one of the listed asset classes.'
            : 'Choose an existing group.',
      );
    }
    if (!['string', 'number'].includes(typeof value)) throw fail('Enter percentages from 0 to 100.');
    const percent = Number(value);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw fail('Enter percentages from 0 to 100.');
    if (percent > 0) clean[key] = percent;
  }
  const sum = Object.values(clean).reduce((sum, value) => sum + value, 0);
  if (Object.keys(clean).length && Math.abs(sum - 100) > 0.01) throw fail('Targets must add up to 100%.');
  return clean;
}

const keyFor = dimension =>
  dimension === 'assetClass'
    ? KEY
    : dimension === 'holding'
      ? HOLDING_TARGETS_KEY
      : `${CLASSIFICATION_TARGET_PREFIX}${dimension}`;

export function createAllocation(store, { today = () => localDate() } = {}) {
  return {
    /** The targets for their page: refused when what is saved can't be read, never shown as none. */
    shown(dimension = 'assetClass') {
      store.cache.mustRead(keyFor(dimension));
      return this.get(dimension);
    },
    get: (dimension = 'assetClass') => {
      const saved = store.cache.get(keyFor(dimension));
      return {
        ...(dimension === 'assetClass' ? {} : { dimension }),
        targets: saved?.targets ?? {},
        ...(saved?.glide ? { glide: saved.glide } : {}),
      };
    },
    /** Replace the targets (and the mix they move to, if any). No targets clears them; otherwise they must add up to 100%. */
    save({ targets = {}, dimension = 'assetClass', glide = null }) {
      const clean = validateAllocation(
        { targets, dimension, glide },
        store.cache.get(CLASSIFICATIONS_KEY)?.classifications || [],
        {
          today: today(),
        },
      );
      store.cache.put(keyFor(dimension), clean);
      return clean;
    },
  };
}
