// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A chart an AI answer asks for, as a fenced ```chart block of JSON. Only a small, checked shape is drawn, with
// Olvos's own chart components: anything else stays text. Nothing from the model is ever rendered as markup.
import { currencies } from '../../shared/core/domain.mjs';

/**
 * @typedef {{ type: 'line' | 'share', title: string, unit: string, labels: string[],
 *   series: { name: string, values: (number | null)[] }[] }} AnswerChart
 * `unit`: a currency code formats the figures as money; any other short unit is written after them.
 */

const MAX_LABELS = 60;
const MAX_SERIES = 4;
/** @param {unknown} value @param {number} max */
const short = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * The chart in a block's JSON, or null when it isn't one Olvos can draw honestly.
 * @param {string} source
 * @returns {AnswerChart | null}
 */
export function parseAnswerChart(source) {
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const value = /** @type {Record<string, unknown>} */ (raw);
  const type = value.type === 'line' || value.type === 'share' ? value.type : null;
  if (!type || !Array.isArray(value.labels) || !Array.isArray(value.series)) return null;
  const labels = value.labels.map(l => short(String(l ?? ''), 40));
  if (labels.length < (type === 'line' ? 2 : 1) || labels.length > MAX_LABELS) return null;
  const series = value.series.slice(0, type === 'share' ? 1 : MAX_SERIES).map(item => {
    const s = /** @type {Record<string, unknown>} */ (item ?? {});
    const values = Array.isArray(s.values)
      ? s.values.slice(0, labels.length).map(v => (typeof v === 'number' && Number.isFinite(v) ? v : null))
      : [];
    return { name: short(s.name, 60), values };
  });
  // Every series covers every label, and has something to draw.
  if (!series.length || series.some(s => s.values.length !== labels.length || s.values.every(v => v === null))) {
    return null;
  }
  // Shares are parts of a whole: no negatives.
  if (type === 'share' && series[0].values.some(v => v !== null && v < 0)) return null;
  return { type, title: short(value.title, 80), unit: short(value.unit, 12), labels, series };
}

/** @param {string} unit */
export const isCurrency = unit => Object.hasOwn(currencies, unit);

/**
 * @typedef {{ label: string, value: number, unit: string, period: string, note: string,
 *   change: { value: number, vs: string } | null }} AnswerFigure
 * A headline figure an AI answer gives as a fenced ```figure block of JSON, drawn as one of Olvos’s own figures.
 */

/**
 * The figure in a block's JSON, or null when it isn't one Olvos can show honestly.
 * @param {string} source
 * @returns {AnswerFigure | null}
 */
export function parseAnswerFigure(source) {
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = /** @type {Record<string, unknown>} */ (raw);
  const label = short(value.label, 60);
  const amount = typeof value.value === 'number' && Number.isFinite(value.value) ? value.value : null;
  if (!label || amount === null) return null;
  const given = /** @type {Record<string, unknown> | null} */ (
    value.change && typeof value.change === 'object' ? value.change : null
  );
  const change =
    given && typeof given.value === 'number' && Number.isFinite(given.value)
      ? { value: given.value, vs: short(given.vs, 40) }
      : null;
  return {
    label,
    value: amount,
    unit: short(value.unit, 12),
    period: short(value.period, 40),
    note: short(value.note, 120),
    change,
  };
}

/** Whether a chart leaves out values it doesn't know (drawn without them, so said under it). */
export const chartPartial = (/** @type {AnswerChart} */ chart) =>
  chart.series.some(s => s.values.some(v => v === null));
