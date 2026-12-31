// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money in to money out as a funnel through one trunk; labels sit in side gutters, never on a ribbon.
// Drawn at its shown size, not scaled, so text stays readable on a phone.
import '../../i18n/text/reports';

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import type { MoneyFlow as Flow } from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { colorFor, shareText } from '../../lib/model';

const BAR = 12;
const GAP = 10;
const SCALE = 300; // height of all the money, before gaps
const MIN = 4; // the thinnest a block may be, or it can't be seen
const ROW = 34; // each block's room, so two lines of label never touch
const MOST = 7; // names shown on a side; the rest are one "Other"
type Item = Flow['left'][number];
type Block = Item & { y: number; height: number };

/** The largest few by name, the rest together: a dozen hairline ribbons say nothing. */
function grouped(side: Item[], other: string): Item[] {
  const sorted = [...side].sort((a, b) => Number(b.kept ?? false) - Number(a.kept ?? false) || b.value - a.value);
  if (sorted.length <= MOST) return sorted;
  const rest = sorted.slice(MOST - 1);
  return [
    ...sorted.slice(0, MOST - 1),
    { name: other, value: rest.reduce((sum, item) => sum + item.value, 0), other: true },
  ];
}
function layout(side: Item[], unit: number) {
  let y = 0;
  return side.map(item => {
    const height = Math.max(MIN, item.value * unit);
    const block: Block = { ...item, y, height };
    y += Math.max(height, ROW) + GAP;
    return block;
  });
}
const tone = (b: Item) => (b.kept ? 'var(--positive)' : b.other ? 'var(--chart-other)' : colorFor(b.name));
/** A band from the left edge (y0..y1) to the right edge (y2..y3), eased through the middle. */
const band = (x1: number, y0: number, y1: number, x2: number, y2: number, y3: number) => {
  const mid = (x1 + x2) / 2;
  return `M${x1},${y0} C${mid},${y0} ${mid},${y2} ${x2},${y2} L${x2},${y3} C${mid},${y3} ${mid},${y1} ${x1},${y1} Z`;
};

export function MoneyFlow({ data }: { data: Flow }) {
  const { t } = useTranslation('reports');
  const { format, hidden } = usePreferences();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const unit = SCALE / data.total;
  // Hidden amounts draw every part the same: the heights are the amounts.
  const drawn = (side: ReturnType<typeof grouped>) =>
    layout(hidden ? side.map(b => ({ ...b, value: data.total / side.length })) : side, unit);
  const left = drawn(grouped(data.left, t('flow.other')));
  const right = drawn(grouped(data.right, t('flow.other')));
  const bottom = (side: Block[]) => (side.length ? side.at(-1)!.y + Math.max(side.at(-1)!.height, ROW) : 0);
  const height = Math.max(bottom(left), bottom(right), SCALE);
  // Room for the names: a third of the width each side on a phone, a fixed gutter on a wide card.
  const narrow = width < 520;
  const gutter = Math.min(190, Math.max(96, width * 0.3));
  const [x1, x2] = [gutter, width - gutter - BAR];
  const trunk = { x: (x1 + x2) / 2, y: (height - SCALE) / 2, height: SCALE };
  // Each block takes its share of the trunk, top to bottom in the order drawn, so no two bands cross.
  const along = (side: Block[]) => {
    const total = side.reduce((sum, b) => sum + b.value, 0) || 1;
    let at = trunk.y;
    return side.map(b => {
      const part = (b.value / total) * trunk.height;
      const span = { block: b, from: at, to: at + part };
      at += part;
      return span;
    });
  };
  const description = [
    ...data.left.map(b => t('flow.inLine', { name: categoryName(b.name), amount: format(b.value) })),
    ...data.right.map(b => t('flow.outLine', { name: categoryName(b.name), amount: format(b.value) })),
  ].join(', ');
  const label = (b: Block, x: number, anchor: 'start' | 'end') => (
    <text key={b.name} x={x} y={b.y + b.height / 2} textAnchor={anchor} className="flow-label">
      <tspan x={x} dy="-2">
        {categoryName(b.name)}
      </tspan>
      <tspan x={x} dy="15" className="flow-value">
        {/* A phone has room for the amount, shortened; a wide card adds its share of the whole. */}
        {narrow
          ? format(b.value, undefined, { compact: true })
          : `${format(b.value)}, ${hidden ? '••' : shareText((b.value / data.total) * 100)}%`}
      </tspan>
    </text>
  );
  return (
    <div className="flow" ref={box}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={description}>
          {along(left).map(({ block, from, to }) => (
            <path
              key={`in-${block.name}`}
              className="flow-band"
              d={band(x1 + BAR, block.y, block.y + block.height, trunk.x, from, to)}
              fill={tone(block)}
            />
          ))}
          {along(right).map(({ block, from, to }) => (
            <path
              key={`out-${block.name}`}
              className="flow-band"
              d={band(trunk.x + BAR, from, to, x2, block.y, block.y + block.height)}
              fill={tone(block)}
            />
          ))}
          <rect className="flow-trunk" x={trunk.x} y={trunk.y} width={BAR} height={trunk.height} rx={3} />
          {left.map(b => (
            <rect key={b.name} x={x1} y={b.y} width={BAR} height={b.height} rx={3} fill={tone(b)} />
          ))}
          {right.map(b => (
            <rect key={b.name} x={x2} y={b.y} width={BAR} height={b.height} rx={3} fill={tone(b)} />
          ))}
          {left.map(b => label(b, x1 - 8, 'end'))}
          {right.map(b => label(b, x2 + BAR + 8, 'start'))}
        </svg>
      )}
    </div>
  );
}
