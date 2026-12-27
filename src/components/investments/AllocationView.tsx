// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments → Allocation: where the money sits at a glance. Half-circle gauges (source, asset class, region,
// sector, currency) and the holdings as a treemap tinted by return. Unknown stays a labelled segment, never spread out.
import '../../i18n/text/allocation';

import { createContext, use, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { exposureOf, FUNDS } from '../../../shared/investments/exposure.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import { peek } from '../../lib/api/client';
import { type FundOverlap, getFundOverlap } from '../../lib/api/investments';
import { currencyName } from '../../lib/currencies';
import { type Holding, isValued } from '../../lib/investments';
import { shareText, topWithOther } from '../../lib/model';
import { plainDecimal } from '../../lib/numbers.mjs';
import { colorAt, Donut, PartCard, partPoint, type Slice, useParts } from '../charts/charts';
import { regionName, shadeOf, WorldMap } from '../charts/WorldMap';
import { Dialog, ReadFailed } from '../ui/ui';

/** How many holdings the composition names one by one before the rest are grouped. */
const COMPOSITION_SHOWN = 9;

type Part = { key: string; name: string; value: number };
/** `code`: a country's two letters, for the map. */
type Row = { name: string; value: number; kind?: string; parts?: Part[]; code?: string };

/** How many named parts a ring draws one by one; the rest are one "Other" segment, never a row of hairlines. */
const RING_NAMED = 4;
/** Parts that say what isn't known or doesn't apply: always drawn apart, never folded into Other. */
const APART = ['unknown', 'not-applicable', 'funds'];

/** The ring's parts, largest first: the named ones and what isn't known or doesn't apply, then the rest as one. */
function ringParts(shown: Row[], other: (count: number) => string): Row[] {
  const named = shown.filter(row => !APART.includes(row.kind ?? ''));
  const apart = shown.filter(row => APART.includes(row.kind ?? ''));
  // Folding a single part saves nothing: it is drawn as itself.
  if (named.length <= RING_NAMED + 1) return shown;
  const rest = named.slice(RING_NAMED);
  const folded: Row = {
    name: other(rest.length),
    value: rest.reduce((sum, row) => sum + row.value, 0),
    kind: 'other',
    parts: rest.map(row => ({ key: row.name, name: row.name, value: row.value })),
  };
  return [...[...named.slice(0, RING_NAMED), ...apart].sort((a, b) => b.value - a.value), folded];
}

/** What a breakdown with nothing known in it says in one line, or null when some of it is known. */
function unknownSummary(rows: Row[]): 'noneApply' | 'noneKnownWhereApplies' | 'noneKnown' | null {
  const listed = rows.filter(r => r.value > 0);
  if (!listed.length || !listed.every(row => APART.includes(row.kind ?? ''))) return null;
  // Not applicable is a valid answer, not a gap: said as such, and only missing facts are called unknown.
  const kinds = new Set(listed.map(row => row.kind));
  return !kinds.has('unknown') && !kinds.has('funds')
    ? 'noneApply'
    : kinds.has('not-applicable')
      ? 'noneKnownWhereApplies'
      : 'noneKnown';
}

const country = (code: string) => {
  try {
    return /^[A-Z]{2}$/.test(code) ? (new Intl.DisplayNames(appLocale(), { type: 'region' }).of(code) ?? code) : code;
  } catch {
    return code;
  }
};

/** A half-circle of segments with the largest named in the middle, and every part drawn listed under it. */
function Gauge({
  title,
  rows,
  format,
  full,
  map = false,
}: {
  title: string;
  rows: Row[];
  /** Countries drawn on the world in place of the ring; what no map can place stays in the list. */
  map?: boolean;
  format: (n: number) => string;
  full: (n: number) => string;
}) {
  const { t } = useTranslation('allocation');
  const { navigate } = useRoute();
  const { hidden } = usePreferences();
  // In the full list, the part whose holdings are shown under it.
  const [inside, setInside] = useState('');
  const explained = rows.some(row => row.parts?.length);
  // Every part, for the full list; the ring and its legend draw the largest and the rest as one.
  const listed = rows.filter(r => r.value > 0).sort((a, b) => b.value - a.value);
  const shown = ringParts(listed, count => t('others', { count }));
  // Hidden amounts draw every part the same size: the ring's and the bar's proportions are the shares they hide.
  const size = (row: Row) => (hidden ? 1 : row.value);
  const total = shown.reduce((s, r) => s + size(r), 0);
  const radius = 80;
  const length = Math.PI * radius;
  const gap = shown.length > 1 ? 3 : 0;
  const starts = shown.map((_, i) => shown.slice(0, i).reduce((sum, r) => sum + (size(r) / total) * length, 0));
  const lead = shown[0];
  const parts = useParts(total > 0 ? shown.length : 0);
  const on = parts.active == null ? null : shown[parts.active];
  // The middle names the part pointed at, or else the largest.
  const named = on ?? lead;
  const [all, setAll] = useState(false);
  // Only what is a country goes on the map; with none, the ring stays.
  const placed = map ? listed.filter(row => row.code && /^[A-Z]{2}$/.test(row.code)) : [];
  const drawn = placed.length ? new Map(placed.map(row => [row.code!, row.value])) : null;
  const colour = (row: Row, i: number) =>
    row.kind === 'unknown' ? 'var(--chart-other)' : colorAt(i, row.kind === 'other');
  const share = (row: Row) => (size(row) / total) * 100;
  const shareLabel = (row: Row, digits?: number) => (hidden ? '••' : shareText(share(row), digits));
  // Nothing in it is known: no ring around "Unknown", just how the whole splits between the reasons, in one line.
  const summary = total > 0 ? unknownSummary(listed) : null;
  if (summary) {
    return (
      <section className="card gauge-card gauge-unknown" aria-label={title}>
        <h2 className="panel-label">{title}</h2>
        <p className="muted">{t(summary)}</p>
        <div className="share-bar" role="img" aria-label={t(`${summary}Label`, { title })}>
          {listed.map((row, i) => (
            <i key={row.name} style={{ width: `${share(row)}%`, background: colour(row, i) }} />
          ))}
        </div>
        <ul className="gauge-legend">
          {listed.map((row, i) => (
            <li key={row.name}>
              <i style={{ background: colour(row, i) }} aria-hidden />
              <span>{row.name}</span>
              <span className="num">{shareLabel(row, 0)}%</span>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section className="card gauge-card" aria-label={title}>
      <h2 className="panel-label">{title}</h2>
      {total > 0 && lead ? (
        <>
          {drawn ? (
            <>
              <p className="gauge-lead">
                <span>{lead.name}</span>
                <strong>{format(lead.value)}</strong>
                <small>{shareLabel(lead)}%</small>
              </p>
              <figure className="spending-map">
                <WorldMap
                  countries={drawn}
                  even={hidden}
                  label={t('gaugeLabel', { title, name: lead.name })}
                  title={(code, amount) =>
                    `${regionName(code)}: ${full(amount)}, ${hidden ? '••' : shareText((amount / total) * 100)}%`
                  }
                />
              </figure>
            </>
          ) : (
            <div
              className="part-ring gauge-ring"
              ref={parts.ref}
              {...parts.ring}
              role="group"
              aria-label={t('partsHelp', { title })}
            >
              <svg
                className="gauge"
                viewBox="0 0 200 112"
                role="img"
                aria-label={t('gaugeLabel', { title, name: lead.name })}
              >
                <path d="M 20 100 A 80 80 0 0 1 180 100" className="gauge-track" />
                {shown.map((row, i) => {
                  const part = (size(row) / total) * length;
                  return (
                    <path
                      key={row.name}
                      d="M 20 100 A 80 80 0 0 1 180 100"
                      className={`gauge-segment ring-part${parts.active == null ? '' : parts.active === i ? ' is-on' : ' is-dim'}`}
                      stroke={colour(row, i)}
                      strokeDasharray={`${Math.max(0.5, part - gap)} ${length}`}
                      strokeDashoffset={-starts[i]}
                    />
                  );
                })}
                {/* Wider than the segment it answers for, so a finger finds it. */}
                {shown.map((row, i) => (
                  <path
                    key={`hit-${row.name}`}
                    d="M 20 100 A 80 80 0 0 1 180 100"
                    className="ring-hit"
                    strokeWidth="40"
                    strokeDasharray={`${Math.max(0.5, (size(row) / total) * length)} ${length}`}
                    strokeDashoffset={-starts[i]}
                    {...parts.part(i)}
                  />
                ))}
              </svg>
              <div className="gauge-centre">
                <span>
                  <i style={{ background: colour(named, on ? (parts.active ?? 0) : 0) }} aria-hidden />
                  {named.name}
                </span>
                <strong>{format(named.value)}</strong>
                <small>{shareLabel(named)}%</small>
              </div>
              {on && parts.active != null && (
                <PartCard
                  // Above the ring, in line with the part: below it would cover the figures in the middle.
                  point={{
                    ...partPoint(
                      100,
                      100,
                      radius,
                      Math.PI + ((starts[parts.active] + ((size(on) / total) * length) / 2) / length) * Math.PI,
                      200,
                      112,
                    ),
                    y: 0,
                    below: false,
                  }}
                  color={colour(on, parts.active)}
                  name={on.name}
                  amount={full(on.value)}
                  share={`${shareLabel(on)}%`}
                  inside={(on.parts ?? []).slice(0, 3).map(p => ({ name: p.name, amount: format(p.value) }))}
                />
              )}
              <span className="sr-only" aria-live="polite">
                {on ? `${on.name}: ${full(on.value)}, ${shareLabel(on)}%` : ''}
              </span>
            </div>
          )}
          {/* Every part drawn, the largest first, so the list reads whole on its own and adds up. */}
          <ul className="gauge-legend" onPointerLeave={parts.leave}>
            {shown.map((row, i) => (
              <li
                key={row.name}
                className={parts.active === i ? 'is-on' : undefined}
                onPointerEnter={parts.part(i).onPointerEnter}
              >
                <i
                  style={{
                    background:
                      drawn && !APART.includes(row.kind ?? '') && row.kind !== 'other'
                        ? shadeOf(row.value, Math.max(...drawn.values()), hidden)
                        : drawn || row.kind === 'unknown'
                          ? 'var(--chart-other)'
                          : colorAt(i, row.kind === 'other'),
                  }}
                  aria-hidden
                />
                <span>{row.name}</span>
                <span className="num">{shareLabel(row, 0)}%</span>
              </li>
            ))}
          </ul>
          {/* The ring names the largest few. The rest are a press away: every part, with its amount and share. */}
          {(listed.length > shown.length || explained) && (
            <button className="text-button gauge-all" onClick={() => setAll(true)}>
              {listed.length > shown.length ? t('showAll', { count: listed.length }) : t('whatsInside')}
            </button>
          )}
          {all && (
            <Dialog title={title} onClose={() => setAll(false)}>
              <div className="share-bar" role="img" aria-label={t('gaugeLabel', { title, name: lead.name })}>
                {listed.map((row, i) => (
                  <i key={row.name} style={{ width: `${share(row)}%`, background: colour(row, i) }} />
                ))}
              </div>
              <ul className="share-list">
                {listed.map((row, i) => (
                  <li key={row.name}>
                    <i style={{ background: colour(row, i) }} aria-hidden />
                    {/* A part made of holdings opens to name them, each a press from its own page. */}
                    {row.parts?.length ? (
                      <button
                        className="text-button"
                        aria-expanded={inside === row.name}
                        onClick={() => setInside(inside === row.name ? '' : row.name)}
                      >
                        {row.name}
                      </button>
                    ) : (
                      <span>{row.name}</span>
                    )}
                    <strong className="num">{full(row.value)}</strong>
                    <span className="num">{shareLabel(row)}%</span>
                    {inside === row.name && (
                      <ul className="share-parts" aria-label={t('insideOf', { name: row.name })}>
                        {row.parts!.map(part => (
                          <li key={part.key}>
                            <button
                              className="text-button"
                              onClick={() => navigate('investments', 'holding', { key: part.key })}
                            >
                              {part.name}
                            </button>
                            <span className="num">{full(part.value)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </Dialog>
          )}
        </>
      ) : (
        <p className="muted">{t('nothing')}</p>
      )}
    </section>
  );
}

/** True where the page already shows the split by source (Investments' Portfolios table): its ring isn't repeated. */
export const SourcesShown = createContext(false);

export function AllocationView({
  holdings,
  total,
  bySource,
  byClass,
}: {
  holdings: Holding[];
  total: number;
  bySource: Row[];
  byClass: Row[];
}) {
  const { t } = useTranslation('allocation');
  const { format } = usePreferences();
  const sourcesShown = use(SourcesShown);
  const compact = (n: number) => format(n, undefined, { compact: true });
  // Only holdings with a known value have a share; the note below says how many are left out.
  const open = holdings.filter(isValued).filter(h => h.positions > 0);
  const unvalued = holdings.filter(h => h.positions > 0 && h.value === null).length;
  // Counted at what was paid: in the shares, at the buy's value, and said so.
  const atCost = open.filter(h => h.atCost).length;
  const { revision } = useData();
  // The funds' holdings by currency come with their overlap, read once and kept.
  const {
    data: overlap,
    failed: overlapFailed,
    retry: overlapRetry,
  } = useRead(getFundOverlap, [], () => peek<FundOverlap>('funds/overlap') ?? null, [revision]);
  const exposure = exposureOf(open, total, overlap);
  // "Not itemised" (cash in the account) isn't a region or sector. Funds without a breakdown get their own part,
  // so only what's left is truly unknown.
  type Bucket = {
    name: string;
    value: number;
    kind: string;
    contributors?: { key: string; name: string; value: number; holding?: { assetClass?: string | null } }[];
  };
  const named = (rows: Bucket[], label: (name: string) => string, notApplicable = t('notApplicable')) =>
    rows
      .filter(r => r.kind !== 'not-itemised')
      .flatMap(r => {
        if (r.kind === 'not-applicable') return [{ name: notApplicable, value: r.value, kind: r.kind }];
        if (r.kind !== 'unknown') {
          return [
            {
              name: label(r.name),
              code: r.name,
              value: r.value,
              kind: r.kind,
              parts: (r.contributors ?? []).map(({ key, name, value }) => ({ key, name, value })),
            },
          ];
        }
        const funds = (r.contributors ?? [])
          .filter(c => FUNDS.includes(c.holding?.assetClass ?? ''))
          .reduce((sum, c) => sum + c.value, 0);
        return [
          { name: t('fundsUnsplit'), value: funds, kind: 'funds' },
          { name: t('unknown'), value: r.value - funds, kind: 'unknown' },
        ].filter(part => part.value > 0.005);
      })
      .sort((a, b) => b.value - a.value);
  // The largest holdings, and the rest as one: a long list (copied portfolios bring hundreds) would otherwise end in a
  // confetti of tiles too small to read and a legend longer than the page.
  const composition: Slice[] = topWithOther(
    open,
    h => h.value,
    h => h.symbol || h.name,
    COMPOSITION_SHOWN,
    h => ({ pnl: h.pnl, invested: h.invested ?? 0 }),
  ).map(row => ({ label: row.label, value: row.value, change: row.change ?? null, other: row.other }));
  const exposures = [
    { title: t('regions'), rows: named(exposure.countries, country, t('noCountry')) },
    { title: t('sectors'), rows: named(exposure.sectors, name => name, t('noSector')) },
    { title: t('currencies'), rows: named(exposure.currencies, currencyName) },
  ];
  // Three cards that would each say only that nothing is known, with the same bar, are one card.
  const shape = (rows: Row[]) =>
    `${unknownSummary(rows)}:${rows.map(row => `${row.kind}=${plainDecimal(row.value, 2)}`).join(',')}`;
  const sameUnknown =
    exposures.every(card => unknownSummary(card.rows)) && new Set(exposures.map(card => shape(card.rows))).size === 1;
  const generic: Record<string, string> = {
    'not-applicable': t('notApplicableAll'),
    funds: t('fundsUnsplit'),
    unknown: t('unknown'),
  };
  const exposureCards = sameUnknown
    ? [
        {
          title: t('exposuresTogether'),
          rows: exposures[0].rows.map(row => ({ ...row, name: generic[row.kind ?? ''] ?? row.name })),
        },
      ]
    : exposures;
  return (
    <div className="stack">
      {unvalued > 0 && <p className="muted allocation-left-out">{t('unvaluedLeftOut', { count: unvalued })}</p>}
      {atCost > 0 && <p className="muted allocation-left-out">{t('atCostIncluded', { count: atCost })}</p>}
      {/* Funds' holdings by currency couldn't be read: said, with a retry, while any earlier answer stays shown. */}
      {overlapFailed && <ReadFailed what={t('overlapWhat')} onRetry={overlapRetry} />}
      <div className="gauge-grid">
        {!sourcesShown && <Gauge title={t('sources')} rows={bySource} format={compact} full={n => format(n)} />}
        <Gauge title={t('classes')} rows={byClass} format={compact} full={n => format(n)} />
        {exposureCards.map(card => (
          <Gauge
            key={card.title}
            title={card.title}
            rows={card.rows}
            format={compact}
            full={n => format(n)}
            map={card.title === t('regions')}
          />
        ))}
      </div>
      {composition.length > 0 && (
        <section className="card composition-card" aria-label={t('composition')}>
          <div className="card-head">
            <h2>{t('composition')}</h2>
          </div>
          <div className="card-body">
            <Donut
              label={t('composition')}
              slices={composition}
              format={compact}
              centerLabel={t('total')}
              initialStyle="treemap"
              vertical
            />
            {/* Shares here are of the holdings alone; elsewhere a share may count cash and whole accounts too. */}
            {holdings.length > open.length && <p className="form-hint">{t('compositionBasis')}</p>}
          </div>
        </section>
      )}
    </div>
  );
}
