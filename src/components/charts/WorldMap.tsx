// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The world with countries shaded by an amount, and a dot for each pinned place. The outlines (Natural Earth, public
// domain) are part of the app and load with the first map, not with the page.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { project } from '../../../shared/cashflow/equalearth.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { ReadFailed } from '../ui/ui';

type World = {
  width: number;
  top: number;
  bottom: number;
  countries: { id: string | null; name: string; box: [number, number, number, number]; d: string }[];
};
let world: Promise<World> | null = null;
const loadWorld = () =>
  (world ??= import('../../assets/world.json')
    .then(module => module.default as World)
    .catch(error => {
      // A failed load isn't kept: the next map, or Try again, asks anew.
      world = null;
      throw error;
    }));

/**
 * The part of the world to draw: around the countries and places spent in, with room around them, never closer than
 * a small country across, and always the whole map's shape so the card keeps its height.
 */
function viewOf(outlines: World, spent: Map<string, number>, points: [number, number][]) {
  const fullHeight = outlines.bottom - outlines.top;
  const aspect = outlines.width / fullHeight;
  const boxes: (readonly [number, number, number, number])[] = [
    ...outlines.countries.filter(country => country.id && spent.has(country.id)).map(country => country.box),
    ...points.map(([x, y]) => [x, y, x, y] as const),
  ];
  if (!boxes.length) return { x: 0, y: outlines.top, width: outlines.width, height: fullHeight };
  const x0 = Math.min(...boxes.map(box => box[0]));
  const y0 = Math.min(...boxes.map(box => box[1]));
  const x1 = Math.max(...boxes.map(box => box[2]));
  const y1 = Math.max(...boxes.map(box => box[3]));
  const width = Math.min(outlines.width, Math.max(140, Math.max(x1 - x0, (y1 - y0) * aspect) * 1.4));
  const height = width / aspect;
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
  return {
    x: clamp((x0 + x1) / 2 - width / 2, 0, outlines.width - width),
    y: clamp((y0 + y1) / 2 - height / 2, outlines.top, outlines.bottom - height),
    width,
    height,
  };
}

export const regionName = (code: string) => {
  try {
    return new Intl.DisplayNames(appLocale(), { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

/** A country's shade: one hue, lighter to darker with the amount (by square root, so smaller ones still show). */
export const shadeOf = (amount: number, most: number, even = false) =>
  `color-mix(in oklab, var(--data) ${even ? 60 : 22 + Math.round(78 * Math.sqrt(amount / (most || 1)))}%, var(--surface-2))`;

export type MapPoint = { lat: number; lon: number; amount: number; title: string };

export function WorldMap({
  countries,
  points = [],
  label,
  title,
  even = false,
}: {
  /** Amounts by two-letter country code. */
  countries: Map<string, number>;
  points?: MapPoint[];
  label: string;
  /** What a shaded country says when pointed at. */
  title: (country: string, amount: number) => string;
  /** One shade for every country and one size for every dot: hidden amounts would show through them. */
  even?: boolean;
}) {
  const { t } = useTranslation();
  const [outlines, setOutlines] = useState<World | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    void loadWorld()
      .then(loaded => live && setOutlines(loaded))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [tries]);
  const most = Math.max(...countries.values(), 0);
  const biggest = Math.max(...points.map(point => point.amount), 0);
  const pinned = points.map(point => project(point.lon, point.lat) as [number, number]);
  const view = outlines ? viewOf(outlines, countries, pinned) : null;
  // Dots keep their size on screen however close the map is drawn.
  const zoom = view && outlines ? view.width / outlines.width : 1;
  // The amounts are in the list beside it either way, so a missing map keeps its room and says it is only the map.
  if (failed) {
    return (
      <div className="spending-map-loading">
        <ReadFailed what={t('ui.theMap')} onRetry={() => setTries(n => n + 1)} />
      </div>
    );
  }
  if (!outlines || !view) return <div className="spending-map-loading" aria-hidden="true" />;
  return (
    <svg viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} role="img" aria-label={label}>
      {outlines.countries.map((country, index) => {
        const amount = country.id ? countries.get(country.id) : undefined;
        return (
          <path
            key={`${country.id}-${index}`}
            d={country.d}
            className={amount ? 'spent' : undefined}
            style={amount ? { fill: shadeOf(amount, most, even) } : undefined}
          >
            {amount ? <title>{title(country.id!, amount)}</title> : null}
          </path>
        );
      })}
      {points.map((point, index) => {
        const [x, y] = pinned[index]!;
        const r = (even ? 6 : 2.5 + 9 * Math.sqrt(point.amount / (biggest || 1))) * zoom;
        return (
          <circle key={`${point.lat},${point.lon}`} cx={x} cy={y} r={r}>
            <title>{point.title}</title>
          </circle>
        );
      })}
    </svg>
  );
}
