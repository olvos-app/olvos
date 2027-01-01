// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Typing and showing numbers in every region format: decimals, hidden amounts, and tick labels.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { setLocale } from '../../../shared/core/locale.mjs';
import { valueScale } from '../../../shared/markets/chart.mjs';
import {
  amountText,
  decimalText,
  drawnShare,
  editableText,
  formatNumber,
  formatPercent,
  hasShortForm,
  MASK,
  maskedNumber,
  maskPercents,
  roundMinor,
  sameAmount,
  showsDigits,
  tickLabels,
  toneOf,
} from '../../../src/lib/numbers.mjs';

afterEach(() => setLocale(''));

test('typed numbers accept a decimal comma and spaces', () => {
  assert.equal(decimalText(' 1 234,5 '), '1234.5');
  assert.equal(decimalText('12.75'), '12.75');
  assert.equal(decimalText(''), '');
});

test('money typed once follows the region format: grouping is never read as decimals', () => {
  setLocale('en-US');
  assert.equal(amountText('1,234'), '1234', 'a comma groups thousands here');
  assert.equal(amountText('25,000'), '25000');
  assert.equal(amountText('1,234.56'), '1234.56');
  assert.equal(amountText('1.234,56'), '1234.56', 'both marks: the last is the decimal');
  assert.equal(amountText('12,5'), '12.5', 'a comma before one or two digits is a decimal anywhere');
  assert.equal(amountText('0,125'), '0.125', 'never grouping after a lone zero');
  assert.equal(amountText('€1,250'), '1250', 'a pasted amount keeps its value');
  assert.equal(amountText('1,250 EUR'), '1250');
  assert.equal(amountText('EUR 1,250'), '1250');
  assert.equal(amountText('\u2066-€1,250\u2069'), '-1250', 'copied from right-to-left text');
  assert.equal(decimalText('\u200f12.5'), '12.5');
  assert.equal(amountText('−42.10'), '-42.10');
  assert.equal(amountText('-€5'), '-5');
  assert.equal(amountText('€-5'), '-5');
  assert.equal(amountText('-EUR 5.10'), '-5.10');
  assert.equal(amountText("1'234.5"), '1234.5');
  assert.equal(amountText('1,234,567'), '1234567');
  setLocale('de-DE');
  assert.equal(amountText('1.234'), '1234', 'a dot groups thousands here');
  assert.equal(amountText('1,234'), '1.234', 'and a comma is the decimal');
  assert.equal(amountText('1.234,56'), '1234.56');
  assert.equal(amountText('1.5'), '1.5');
  setLocale('');
  for (const text of ['not a number', '1e3', '0x10', 'Infinity', '12abc34', '--5', '1.2.3,4,5', '10k', '2M', '1.5k']) {
    assert.ok(!Number.isFinite(Number(amountText(text))), `${text} is refused`);
    assert.ok(!Number.isFinite(Number(decimalText(text))), `${text} is refused`);
  }
});

test('quantities, prices, rates and saved values: a lone mark is always the decimal, in every region', () => {
  for (const locale of ['en-US', 'de-DE', 'fr-FR']) {
    setLocale(locale);
    assert.equal(decimalText('23.455'), '23.455', `${locale}: a quote the app wrote`);
    assert.equal(decimalText('0.125'), '0.125');
    assert.equal(decimalText('33,333'), '33.333', `${locale}: a share typed with a comma`);
    assert.equal(decimalText(' 1 234,5 '), '1234.5');
    assert.equal(decimalText('1,234.56'), '1234.56');
    assert.equal(decimalText(''), '');
  }
  setLocale('de-DE');
  // A field that rewrites its text as it is typed never jumps: each step reads the same as the last.
  let shown = '';
  for (const key of '0,125') shown = decimalText(shown + key) || shown + key;
  assert.equal(Number(shown), 0.125);
  setLocale('');
});

test('percentages follow the region format', () => {
  setLocale('en-GB');
  assert.equal(formatPercent(12.5), '12.5%');
  assert.equal(formatPercent(-6.3), '-6.3%');
  assert.equal(formatPercent(7, 2, { sign: true }), '+7.00%');
  assert.equal(formatPercent(-0.04), '0.0%');
  assert.equal(formatPercent(0.02, 1, { sign: true }), '0.0%');
  setLocale('de-DE');
  assert.equal(formatPercent(12.5).replace(/\s/u, ' '), '12,5 %');
});

test('a share is drawn only where it reads as part of a whole, at the width it is written at', () => {
  setLocale('en-US');
  for (const [percent, width] of [
    [0, 0],
    [0.04, 0],
    [-0.04, 0],
    [26.3, 26.3],
    [100, 100],
    [100.04, 100],
  ]) {
    assert.equal(drawnShare(percent), width, String(percent));
  }
  // Written with a minus, or above a hundred: only the number.
  for (const percent of [-0.05, -0.06, -20, 100.06, 150, NaN]) assert.equal(drawnShare(percent), null, String(percent));
  assert.equal(formatPercent(-0.06), '-0.1%');
  assert.equal(formatPercent(-0.04), '0.0%');
});

// The app's money format (src/app/preferences.tsx): a short form, or fixed decimals for labels that must stay apart.
const money =
  (/** @type {string} */ locale) =>
  (/** @type {number} */ n, /** @type {{ compact?: boolean, digits?: number }} */ { compact = false, digits } = {}) =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'EUR',
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: digits ?? (compact ? 1 : 2),
      minimumFractionDigits: compact ? 0 : (digits ?? 2),
    });

test('a hidden amount keeps its sign and currency, and nothing of its size in any script', () => {
  const cases = [
    [money('ar-EG')(0), 30400],
    [money('ar-EG')(0, { compact: true }), 30400],
    [money('de-DE')(0, { compact: true }), 1200000],
    [money('de-DE')(0, { compact: true }), 4500],
    [money('en-US')(0, { compact: true }), -1200000],
    [money('hi-IN-u-nu-deva')(0), 1234567.89],
  ];
  for (const [formatter, n] of cases) {
    const plain = formatter.format(n);
    const masked = maskedNumber(formatter, n);
    assert.ok(masked.includes(MASK), plain);
    assert.doesNotMatch(masked, /\p{N}/u, plain);
    assert.doesNotMatch(masked, /Mio|Tsd|K|M|B|ألف|مليون/u, plain);
    assert.ok(masked.includes('€'), plain);
  }
  assert.match(maskedNumber(money('en-US')(0, { compact: true }), -1200000), /^-€•••••$/u);
  assert.equal(maskedNumber(money('de-DE')(0, { compact: true }), 1200000).replace(/\s/gu, ' '), '••••• €');
});

test('value ticks never share a label: more decimals, then the full amount', () => {
  setLocale('en-US');
  const label = (/** @type {number} */ n, /** @type {{ compact: boolean, digits: number }} */ options) =>
    money('en-US')(0, options).format(n);
  for (const values of [
    [1000000, 1000100],
    [9.96, 9.98],
    [120000, 180000],
    [5, 5],
  ]) {
    const ticks = valueScale(values).ticks;
    const labels = tickLabels(ticks, label);
    assert.equal(new Set(labels).size, ticks.length, `${values}: ${labels}`);
  }
  // A wide range keeps the short form.
  assert.deepEqual(tickLabels([200000, 150000, 100000], label), ['€200K', '€150K', '€100K']);
  // Close tick values get the decimals that tell them apart.
  assert.deepEqual(tickLabels([1040000, 1000000, 960000], label), ['€1.04M', '€1M', '€960K']);
  assert.deepEqual(tickLabels([10, 9.97, 9.94], label), ['€10', '€9.97', '€9.94']);
  // Ticks a short form cannot part fall back to the full amount, as precise as their spacing.
  assert.deepEqual(tickLabels([1000.003, 1000.002, 1000.001], label), ['€1,000.003', '€1,000.002', '€1,000.001']);
});

test('a hidden amount reads the same, small or large, short form or not: only its sign shows', () => {
  for (const locale of ['nl-NL', 'en-US', 'de-DE', 'ar-EG']) {
    const short = money(locale)(0, { compact: true });
    const full = money(locale)(0);
    const losses = [-10, -1000, -1200000].flatMap(n => [maskedNumber(short, n), maskedNumber(full, n)]);
    const gains = [10, 1000, 1200000].flatMap(n => [maskedNumber(short, n), maskedNumber(full, n)]);
    assert.equal(new Set(losses).size, 1, `${locale}: ${losses}`);
    assert.equal(new Set(gains).size, 1, `${locale}: ${gains}`);
    assert.notEqual(losses[0], gains[0], locale);
  }
});

test('ticks round to zero as zero, and float residue never splits one amount into three', () => {
  setLocale('en-US');
  const label = (/** @type {number} */ n, /** @type {{ compact: boolean, digits: number }} */ options) =>
    money('en-US')(0, options).format(n);
  const ticks = valueScale([0.12, 0.85]).ticks;
  const labels = tickLabels(ticks, label);
  assert.equal(new Set(labels).size, ticks.length, String(labels));
  for (const text of labels) assert.doesNotMatch(text, /^-€0(\.0+)?$/u, String(labels));
  assert.deepEqual(tickLabels([0.4, -0.001, -0.4], label), ['€0.4', '€0', '-€0.4']);
  // €0.10 and €0.20 in cash against €0.30 owed: zero, not 5.6e-17.
  const day = roundMinor(0.1 + 0.2 - 0.3, 2);
  assert.ok(Object.is(day, 0));
  assert.equal(roundMinor(-0.001, 2), 0);
  assert.ok(Object.is(roundMinor(-0.001, 2), 0));
  assert.equal(roundMinor(1234.5678, 0), 1235);
  const flat = valueScale([day, 0]).ticks;
  assert.equal(new Set(tickLabels(flat, label)).size, flat.length);
});

test('a number the app wrote, put in a field, reads back as itself after an edit in any region', () => {
  for (const locale of ['en-US', 'de-DE', 'fr-FR']) {
    setLocale(locale);
    assert.equal(amountText(editableText(23.456)), '23.456', locale);
    // Changing a digit keeps its decimal mark: 24.456, never 24456.
    assert.equal(amountText(editableText('23.456').replace('3', '4')), '24.456', locale);
    assert.equal(amountText(editableText(1500)), '1500', locale);
  }
  setLocale('');
});

test('a typed number with misplaced separators is no number, in any region', () => {
  for (const locale of ['en-US', 'de-DE', 'en-IN']) {
    setLocale(locale);
    for (const bad of ['1..23', '1.2.3', '12,34,56', '12 34', '1,234.5,6']) {
      assert.ok(Number.isNaN(Number(amountText(bad))), `${locale} ${bad}`);
      assert.ok(Number.isNaN(Number(decimalText(bad))), `${locale} ${bad}`);
    }
    assert.equal(amountText('1,23,456.78'), '123456.78', locale);
    assert.equal(amountText('1 234,5'), '1234.5', locale);
    assert.equal(amountText('1,234,567'), '1234567', locale);
  }
  setLocale('');
});

test('digits of another script read as the same number, with the Arabic decimal and group marks', () => {
  for (const locale of ['ar-EG', 'fa-IR', 'en-US']) {
    setLocale(locale);
    assert.equal(amountText('١٬٢٣٤٫٥٦'), '1234.56', locale);
    assert.equal(decimalText('۱۲٫۵'), '12.5', locale);
    assert.equal(amountText('१२३४'), '1234', locale);
    assert.equal(amountText('１２３'), '123', locale);
    assert.ok(Number.isNaN(Number(amountText('١٬٢٬٣'))), locale);
  }
  setLocale('');
});

test('a plain number follows the region, and one that rounds to zero has no minus', () => {
  setLocale('de-DE');
  assert.equal(formatNumber(4.5), '4,5');
  setLocale('en-US');
  assert.equal(formatNumber(1234.5, 2), '1,234.50');
  assert.equal(formatNumber(2, 2, 0), '2');
  assert.equal(formatNumber(2.25, 2, 0), '2.25');
  assert.equal(formatNumber(-0.04), '0.0');
  assert.equal(formatNumber(-0.06), '-0.1');
  setLocale('');
});

test('a gain or a loss is coloured only when it is written as one', () => {
  assert.equal(toneOf(0.01), 'positive');
  assert.equal(toneOf(-0.01), 'negative');
  for (const none of [0, 0.004, -0.004, null, undefined, NaN]) assert.equal(toneOf(none), undefined);
  assert.equal(toneOf(0.04, 0.05), undefined);
});

test('hidden shares and hidden figures are told apart in every script’s digits', () => {
  for (const locale of ['en-GB', 'de-DE', 'ar-EG', 'fa-IR', 'hi-IN-u-nu-deva']) {
    setLocale(locale);
    const share = formatPercent(41.5, 1);
    const masked = maskPercents(`Largest: ${share}, over`);
    assert.ok(showsDigits(share), locale);
    assert.ok(!showsDigits(masked), `${locale}: ${masked}`);
    assert.match(masked, /^Largest: .?••%.*, over$/u);
    const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
    assert.ok(showsDigits(money.format(1234.5)), locale);
    assert.ok(!showsDigits(maskedNumber(money, 1234.5)), locale);
  }
});

test('two amounts are the same when their currency shows them alike', () => {
  assert.equal(sameAmount(10.004, 10.001), true);
  assert.equal(sameAmount(10.01, 10.02), false);
  assert.equal(sameAmount('10.40', 10.4), true);
  assert.equal(sameAmount(100.4, 100.1, 0), true);
  assert.equal(sameAmount(100.4, 101.1, 0), false);
});

test('an amount is shortened only where the language has a short form for it', () => {
  assert.equal(hasShortForm(1620.24, 'en-GB'), true);
  assert.equal(hasShortForm(1620.24, 'es-ES'), true);
  assert.equal(hasShortForm(850, 'en-GB'), false);
  // German writes thousands out and shortens millions.
  assert.equal(hasShortForm(1620.24, 'de-DE'), false);
  assert.equal(hasShortForm(1234567, 'de-DE'), true);
  assert.equal(hasShortForm(-1234567, 'de-DE'), true);
});
