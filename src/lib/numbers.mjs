// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Numbers people type and percentages they read, in the region's format.
import { groupsValid, spacedValid } from '../../shared/core/grouping.mjs';
import { appLocale } from '../../shared/core/locale.mjs';
import { figure } from './direction.mjs';

/** @type {Map<string, string>} */
const decimalMarks = new Map();
/** The region format's decimal mark: "." in en-US, "," in de-DE. */
function decimalMark() {
  const locale = appLocale() ?? '';
  let mark = decimalMarks.get(locale);
  if (!mark) {
    const parts = new Intl.NumberFormat(appLocale()).formatToParts(1.5);
    mark = parts.find(part => part.type === 'decimal')?.value === ',' ? ',' : '.';
    decimalMarks.set(locale, mark);
  }
  return mark;
}

/**
 * Text as a plain decimal string for quantities, prices and rates: a lone "," or "." is the decimal mark ("12,5" is
 * 12.5, "1.234,56" is 1234.56).
 * @param {string} text
 */
export function decimalText(text) {
  return readTyped(text, false);
}

/**
 * Money typed once into a form, in the region's format: also "1,234" is 1234 where a comma groups thousands, and
 * "1.234" is 1234 where a dot does. Never for a value the app wrote itself, which always uses ".".
 * @param {string} text
 */
export function amountText(text) {
  return readTyped(text, true);
}

/**
 * A number the app wrote ("23.456", a quote or a saved value) as text to edit in the region's format: its decimal mark
 * the region's, no grouping, so `amountText` reads it back as the same number whatever is changed in it.
 * @param {number | string} value
 */
export function editableText(value) {
  const text = String(value);
  return decimalMark() === ',' ? text.replace('.', ',') : text;
}

/** The first digit of each digit set a phone keyboard types: Arabic-Indic, Persian, Devanagari, Bengali, Thai and
 * full-width. */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xe50, 0xff10];

/** Digits of another script as 0 to 9, and the Arabic decimal and group marks as "." and ",". */
function latinDigits(/** @type {string} */ text) {
  return text
    .replace(/\p{Nd}/gu, digit => {
      const code = digit.codePointAt(0) ?? 0;
      const zero = ZEROS.find(z => code >= z && code <= z + 9);
      return zero === undefined ? digit : String(code - zero);
    })
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',');
}

/** @param {string} text @param {boolean} grouping */
function readTyped(text, grouping) {
  // A figure copied from right-to-left text brings the unseen marks that held it together.
  const typed = latinDigits(String(text ?? '').replace(/[\u200e\u200f\u061c\u2066-\u2069]/g, '')).trim();
  if (!typed) return '';
  // Only a currency sign or a three-letter code goes: "10k" or "2M" are not numbers, never 10 or 2.
  // Spaces and apostrophes group thousands only before three digits: "1 234" is a number, "12 34" a typo.
  if (!spacedValid(typed.replace(/^[^\d]+|[^\d.,]+$/gu, ''))) return 'NaN';
  const bare = typed
    .replace(/[\s'’]/g, '')
    .replace(/^[−–]/, '-')
    .replace(/^([-+]?)(?:\p{Sc}+|[A-Za-z]{3}(?=[\d.,+\-−–]))/u, '$1')
    .replace(/(?<=[\d.,])(?:\p{Sc}+|[A-Za-z]{3})$/u, '')
    .replace(/^[−–]/, '-');
  const match = /^([-+]?)(\d[\d.,]*|[.,]\d+)$/.exec(bare);
  // Never a number JavaScript would still read ("1e3", "0x10", "Infinity").
  if (!match) return 'NaN';
  const [, sign, digits] = match;
  const point = pointIn(digits, grouping);
  if (point === undefined) return 'NaN';
  const at = point ? digits.lastIndexOf(point) : -1;
  const grouped = at < 0 ? digits : digits.slice(0, at);
  // Marks in the whole part group thousands where thousands go: "1..23" or "1.2.3" is a typo, never 123.
  const group = point ? (point === '.' ? ',' : '.') : (/[.,]/.exec(grouped)?.[0] ?? null);
  if (!groupsValid(grouped, group)) return 'NaN';
  const whole = grouped.replace(/[.,]/g, '');
  const fraction = at < 0 ? '' : `.${digits.slice(at + 1)}`;
  return `${sign === '-' ? '-' : ''}${whole || '0'}${fraction}`;
}

/** The decimal mark in digits, null when there is none, undefined when they can't be a number: with both marks the
 * last, once; a repeated lone mark groups; with `grouping`, a lone mark that groups thousands in this region and is
 * followed by exactly three digits groups too; any other lone mark is the decimal. */
function pointIn(/** @type {string} */ digits, /** @type {boolean} */ grouping) {
  const dot = digits.lastIndexOf('.');
  const comma = digits.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    const mark = dot > comma ? '.' : ',';
    return digits.indexOf(mark) === digits.lastIndexOf(mark) ? mark : undefined;
  }
  const mark = dot >= 0 ? '.' : comma >= 0 ? ',' : null;
  if (!mark) return null;
  if (digits.indexOf(mark) !== digits.lastIndexOf(mark)) return null;
  const after = digits.length - digits.indexOf(mark) - 1;
  const leadingZero = /^0[.,]/.test(digits);
  return grouping && mark !== decimalMark() && after === 3 && !leadingZero ? null : mark;
}

/** A figure that rounds to zero at `digits` decimals is zero, so it is written without a sign. */
const shownPercent = (/** @type {number} */ percent, /** @type {number} */ digits) =>
  Math.abs(percent) < 0.5 * 10 ** -digits ? 0 : percent;

/**
 * A percentage (12.5 for 12.5%) in the region's format, such as "12.5%" or "12,5 %". `sign` marks gains with a plus;
 * a figure that rounds to zero carries no sign.
 * @param {number} percent
 * @param {number} [digits]
 * @param {{ sign?: boolean }} [options]
 */
export function formatPercent(percent, digits = 1, { sign = false } = {}) {
  const shown = shownPercent(percent, digits);
  const formatter = new Intl.NumberFormat(appLocale(), {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: sign ? 'exceptZero' : 'auto',
  });
  return figure(formatter.format(shown / 100));
}

/**
 * A plain number in the region's format with a fixed number of decimals, such as "4.5" or "4,5"; one that rounds to
 * zero has no minus.
 * @param {number} n
 * @param {number} [digits]
 * @param {number} [fewest] decimals always written; 0 leaves the zeros off a rate someone typed
 */
export function formatNumber(n, digits = 1, fewest = digits) {
  const formatter = new Intl.NumberFormat(appLocale(), {
    minimumFractionDigits: fewest,
    maximumFractionDigits: digits,
    signDisplay: 'negative',
  });
  return figure(formatter.format(n));
}

/**
 * A number as plain decimal text for a field, a key, a file or a drawing's path; never for something to read.
 * @param {number} n
 * @param {number} digits
 */
export const plainDecimal = (n, digits) => n.toFixed(digits); // convention: allow number-format

/**
 * The colour of a gain or a loss; one that is written as zero (under `least`) has neither, as has an unknown one.
 * @param {number | null | undefined} n
 * @param {number} [least]
 * @returns {'positive' | 'negative' | undefined}
 */
export const toneOf = (n, least = 0.005) =>
  n == null || !(Math.abs(n) >= least) ? undefined : n > 0 ? 'positive' : 'negative'; // convention: allow tone

/**
 * The width a share is drawn at, in percent, or null where it can't be part of a whole: above 100% (borrowing) or below
 * zero, judged as the share is written (formatPercent's rounding, one decimal).
 * @param {number} percent
 */
export function drawnShare(percent) {
  const shown = shownPercent(percent, 1);
  return shown >= 0 && Math.round(shown * 10) <= 1000 ? Math.min(100, shown) : null;
}

/**
 * Whether `locale` has a short form for `n` ("1.6K", "12,3 mil"). German and Chinese have none for thousands: their
 * short notation only drops decimals and separators ("1620,2"), so such an amount is written out instead.
 * @param {number} n
 * @param {string | undefined} locale
 */
export const hasShortForm = (n, locale) =>
  new Intl.NumberFormat(locale, { notation: 'compact' }).formatToParts(n).some(part => part.type === 'compact');

/** What a hidden amount shows instead of its figure. */
export const MASK = '•••••';
// Every part of a formatted number that says how much: digits of any script, separators and size words ("K", "Mio.").
const FIGURE_PARTS = new Set([
  'integer',
  'group',
  'decimal',
  'fraction',
  'compact',
  'exponentSeparator',
  'exponentMinusSign',
  'exponentInteger',
  'infinity',
  'nan',
]);

// Standard-notation formatters for masks, one per locale and currency.
/** @type {Map<string, Intl.NumberFormat>} */
const standard = new Map();

/**
 * `n` hidden the way `formatter` would write it: the sign, currency and spacing stay, so the layout still reads, and
 * the whole figure is MASK. The mask is drawn from a fixed amount of the same sign in standard notation, so a small
 * and a large amount look the same even where a short form ("1K") would move the sign or the currency.
 * @param {Intl.NumberFormat} formatter
 * @param {number} n
 */
export function maskedNumber(formatter, n) {
  const { locale, numberingSystem, style, currency, currencyDisplay, signDisplay } = formatter.resolvedOptions();
  const key = [locale, numberingSystem, style, currency, currencyDisplay, signDisplay].join('|');
  let plain = standard.get(key);
  if (!plain) {
    plain = new Intl.NumberFormat(locale, { numberingSystem, style, currency, currencyDisplay, signDisplay });
    standard.set(key, plain);
  }
  // Negative zero and tiny losses keep their minus, as the formatter would show it.
  const representative = n < 0 || Object.is(n, -0) ? -1 : n > 0 ? 1 : 0;
  const parts = plain.formatToParts(representative);
  const figure = parts.map((part, i) => (FIGURE_PARTS.has(part.type) ? i : -1)).filter(i => i >= 0);
  if (!figure.length) return MASK;
  const text = [
    ...parts.slice(0, figure[0]).map(part => part.value),
    MASK,
    ...parts.slice(figure.at(-1) + 1).map(part => part.value),
  ].join('');
  // Anything numeric left outside the figure (a locale's unusual literal) means the whole text goes.
  return /\p{N}/u.test(text) ? MASK : text;
}

/**
 * An amount rounded to its currency's minor unit (`places` decimals), so sums of floats leave no residue such as
 * 5.6e-17 that a chart would scale to. Never negative zero.
 * @param {number} value
 * @param {number} [places]
 */
export function roundMinor(value, places = 2) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor + 0;
}

/**
 * Whether two amounts read the same once rounded to the currency's minor unit. Their formatted texts never say: with
 * amounts hidden, every one is the same mask.
 * @param {number | string} a
 * @param {number | string} b
 * @param {number} [places]
 */
export const sameAmount = (a, b, places = 2) => roundMinor(Number(a), places) === roundMinor(Number(b), places);

/**
 * Labels for a chart's value ticks that never repeat: short forms ("€1.2M") with as few decimals as keep them apart,
 * else the full amount with as many decimals as the tick spacing needs. `label` formats one value.
 * @param {number[]} ticks
 * @param {(value: number, options: { compact: boolean, digits: number }) => string} label
 */
export function tickLabels(ticks, label) {
  const apart = (/** @type {string[]} */ labels) => new Set(labels).size === labels.length;
  // A value that rounds to zero is written as zero, never "-€0", and counts as the same label as zero.
  const write = (/** @type {{ compact: boolean, digits: number }} */ options) => {
    const zero = label(0, options);
    const negativeZero = label(-0, options);
    return ticks.map(value => {
      const text = label(value, options);
      return text === negativeZero ? zero : text;
    });
  };
  for (const digits of [0, 1, 2]) {
    const labels = write({ compact: true, digits });
    if (apart(labels)) return labels;
  }
  const gaps = ticks
    .slice(1)
    .map((value, i) => Math.abs(value - ticks[i]))
    .filter(gap => gap > 0);
  const step = gaps.length ? Math.min(...gaps) : 0;
  // A hair of slack, so a step of 0.001 stored as 0.000999… still asks for three decimals.
  const least = step > 0 ? Math.min(6, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))) : 0;
  let labels = write({ compact: false, digits: least });
  for (let digits = least + 1; !apart(labels) && digits <= least + 2; digits++) {
    labels = write({ compact: false, digits });
  }
  return labels;
}

/** Whether a formatted figure shows its digits, in any script: a hidden one has none. */
export const showsDigits = text => /\p{Nd}/u.test(text);

/** Risk checks whose percentages are shares of what you own, and so hidden with amounts. */
export const SHARE_CHECKS = ['concentration', 'cash', 'currency', 'account'];

/** A sentence with its percentages masked, for figures hidden with amounts. */
export const maskPercents = text =>
  String(text).replace(/[−-]?\p{Nd}[\p{Nd}.,٫٬\s]*[\u200e\u200f\u061c]*[%٪]/gu, '••%');
