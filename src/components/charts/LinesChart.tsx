// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Multi-series charts share axes, exact read-outs and missing-value handling with account history.

import { timePositions } from '../../../shared/markets/chart.mjs';
import { listText } from '../../lib/listText';
import { type Candle, Plot, type PlotLine, type Trade } from './Plot';
export type Line = PlotLine;
export function LinesChart({
  series,
  format,
  axisFormat,
  floor = 0,
  labels,
  dates,
  candles,
  area = false,
  trades,
  label,
  marks,
  marksLabel,
  height,
  styleKey,
  projected,
}: {
  /** Every line is worked out ahead, none recorded. */
  projected?: boolean;
  /** The key its chosen style is kept under, when the label is made of changing words (an assistant's answer). */
  styleKey?: string;
  /** How tall the drawing is, where its card has more room than the usual chart takes. */
  height?: number;
  /** Dated events on the line, by index, and their legend entry. */
  marks?: { index: number; label: string }[];
  marksLabel?: string;
  /** The chart's name, and the key its chosen style is kept under: give one when the series' own names can change. */
  label?: string;
  trades?: Trade[];
  /** Start as a filled area (one price over time reads best that way); the person's own choice of style still wins. */
  area?: boolean;
  candles?: (Candle | null)[];
  series: Line[];
  format: (n: number) => string;
  /** The value axis's labels, shorter than a reading's ("€20k"); else `format`. */
  axisFormat?: (n: number) => string;
  floor?: number | null;
  labels?: string[];
  dates?: string[];
}) {
  // The words between the names follow the language of the page, not the region numbers are formatted for.
  const count = Math.max(0, ...series.map(s => s.values.length));
  const positions = dates ? timePositions(dates) : Array.from({ length: count }, (_, i) => i / Math.max(1, count - 1));
  return (
    <figure className="band-chart">
      <Plot
        series={series}
        projected={projected}
        candles={candles}
        area={area}
        trades={trades}
        marks={marks}
        marksLabel={marksLabel}
        format={format}
        axisFormat={axisFormat}
        floor={floor}
        positions={positions}
        labels={labels ?? positions.map((_, i) => String(i + 1))}
        // Named for its lines, joined the way the language joins a list. The style a person chose stays under the
        // key it always had, whatever the language.
        label={label ?? listText(series.map(s => s.label))}
        styleKey={styleKey ?? label ?? series.map(s => s.label).join(' and ')}
        {...(height ? { height } : {})}
      />
    </figure>
  );
}
