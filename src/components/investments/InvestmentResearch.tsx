// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Exposure is a decomposition of the portfolio, including unknowns; fund costs and payments are clearly conditional.
import '../../i18n/text/research';

import { Layers3, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { listingsToTell } from '../../../shared/core/identifiers.mjs';
import { exposureOf, factGaps } from '../../../shared/investments/exposure.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import { peek } from '../../lib/api/client';
import { type FundOverlap, getFundOverlap } from '../../lib/api/investments';
import { type Holding, isValued } from '../../lib/investments';
import { continued, shortDate } from '../../lib/model';
import { formatPercent } from '../../lib/numbers.mjs';
import { Identity } from '../identity/Identity';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Bar, Card, ReadFailed, Stat } from '../ui/ui';
import { DerivedHistory } from './DerivedHistory';
import { InstrumentEditor } from './InstrumentEditor';
type Overlap = {
  key: string;
  name: string;
  value: number;
  routes: {
    kind: 'direct' | 'fund';
    holding: Holding;
    name: string;
    value: number;
    asOf: string | null;
    standIn: 'same' | 'similar' | null;
  }[];
};
export function InvestmentResearch({ holdings, total }: { holdings: Holding[]; total: number }) {
  const { t } = useTranslation('research');
  const model = useModel();
  const statements = model.investments.filter(
    a => (a.source?.atCost || a.source?.pricedAt) && holdings.some(h => h.sources.some(s => s.id === a.id)),
  );
  const { format, share } = usePreferences();
  const { navigate } = useRoute();
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState<Holding | null>(null);
  const [allRoutes, setAllRoutes] = useState(false);
  const { revision } = useData();
  const {
    data: overlap,
    failed: overlapFailed,
    retry: overlapRetry,
  } = useRead(getFundOverlap, [], () => peek<FundOverlap>('funds/overlap') ?? null, [revision]);
  const data = exposureOf(holdings, total, overlap);
  // By the fund it is (two funds that shared a wrong ISIN until one was corrected are two), else as listed.
  const byKey = (key: string) =>
    holdings.find(h =>
      (h.fundKeys?.length ? h.fundKeys : h.metadataKeys?.length ? h.metadataKeys : [h.key]).includes(key),
    );
  const pairs = (overlap?.pairs ?? []).flatMap(p => {
    const a = byKey(p.a);
    const b = byKey(p.b);
    return a && b && a !== b && p.percent > 0 ? [{ ...p, a, b }] : [];
  });
  // Funds read from another fund on their index: counted once, the route list says which.
  const standIns = Object.entries(overlap?.funds ?? {}).filter(([key, f]) => f.via && byKey(key));
  const standInNote =
    standIns.length > 0
      ? t(standIns.some(([, f]) => f.via === 'similar') ? 'standInSimilar' : 'standIn', { count: standIns.length })
      : null;
  const ROUTES_SHOWN = 10;
  const routes = data.overlaps as Overlap[];
  const shownRoutes = allRoutes ? routes : routes.slice(0, ROUTES_SHOWN);
  // As you hold it, when you do; else by its ISIN, which is what the funds' own lists are matched on.
  const securities = routes.map(
    r => r.routes.find(route => route.kind === 'direct')?.holding ?? { name: r.name, isin: r.key },
  );
  const shownSecurities = securities.slice(0, shownRoutes.length);
  // Worked out over every route, so a row's label stays the same when the rest are shown.
  const shownListings = listingsToTell(securities).slice(0, shownRoutes.length);
  const [gap] = factGaps(holdings.filter(isValued)) as (Holding & { value: number })[];
  const known = ({ known, eligible }: { known: number; eligible: number }) =>
    eligible > 0 ? share((known / eligible) * 100, 0) : '—';
  const dated = holdings.filter(h => h.facts);
  const latest =
    dated
      .map(h => h.facts!.asOf)
      .sort()
      .at(-1) ?? '';
  const eligible = holdings.filter(h => h.positions > 0);
  return (
    <div className="stack">
      <Card className="research-card" title={t('title')} notes={[t('subtitle')]}>
        {dated.length ? (
          <>
            <div className="research-stats">
              <Stat
                label={t('sectorsKnown')}
                value={known(data.coverage.sector)}
                hint={t('of', { amount: format(data.coverage.sector.eligible) })}
              />
              <Stat
                label={t('countriesKnown')}
                value={known(data.coverage.country)}
                hint={t('of', { amount: format(data.coverage.country.eligible) })}
              />
              <Stat label={t('latestFacts')} value={shortDate(latest)} hint={t('holdings', { count: dated.length })} />
            </div>
            {gap && (
              <div className="research-summary">
                <p>
                  {/* The name is a child, never parsed as markup. */}
                  <Trans
                    t={t}
                    i18nKey="gap"
                    values={{ value: format(gap.value) }}
                    components={[<strong key="name">{gap.name}</strong>]}
                  />
                </p>
                <Button variant="secondary" onClick={() => setEditing(gap)}>
                  <Pencil size={15} /> {t('addFacts')}
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="research-empty">
            <Layers3 size={22} aria-hidden="true" />
            <div>
              <strong>{gap ? t('noFacts') : t('nothingNeeds')}</strong>
            </div>
          </div>
        )}
        {!!eligible.length && (
          <div className="research-actions">
            {gap && !dated.length && (
              <Button onClick={() => setEditing(gap)}>
                <Pencil size={15} /> {t('addFactsFor', { name: gap.symbol || gap.name })}
              </Button>
            )}
            {/* Picking a holding opens its facts straight away: one step, not a picker and a second button. */}
            <SelectField
              label={gap && !dated.length ? t('orAnother') : t('addOrCheck')}
              value={selected}
              placeholder={t('chooseHolding')}
              onChange={key => {
                setSelected('');
                const holding = eligible.find(h => h.key === key);
                if (holding) setEditing(holding);
              }}
              options={eligible.map(h => ({ value: h.key, label: h.name, hint: h.symbol || undefined }))}
            />
          </div>
        )}
        {!!dated.length && (
          <details>
            <summary>{t('factsAndDates')}</summary>
            <ul className="fee-list research-list">
              {dated.map(h => (
                // The security as rows show one, where its facts came from beneath, and their date apart.
                <li key={h.key} className="research-fact">
                  <Identity
                    security={h}
                    size={24}
                    detail={
                      h.factsFrom === 'provider'
                        ? continued(t('fromReference', { reference: h.facts?.reference }))
                        : h.facts?.reference
                    }
                  />
                  <span className="num">{shortDate(h.facts!.asOf)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      {overlapFailed && <ReadFailed what={t('overlapWhat')} onRetry={overlapRetry} />}
      {(dated.length > 0 || data.overlapCoverage.funds > 0) && (
        <div className="grid-2">
          {pairs.length > 0 && (
            <Card className="research-card" title={t('pairsTitle')} subtitle={t('pairNote')}>
              <ul className="overlap-pairs">
                {pairs.map(p => (
                  // Two funds, each as rows show a security, and the share of them that is the same.
                  <li
                    key={`${p.a.key}:${p.b.key}`}
                    className="overlap-pair"
                    aria-label={t('pair', { a: p.a.name, b: p.b.name })}
                  >
                    <span className="overlap-pair-funds">
                      <Identity security={p.a} size={24} />
                      <Identity security={p.b} size={24} />
                    </span>
                    <strong className="num">{formatPercent(p.percent, 0)}</strong>
                    <Bar performance value={p.percent} max={100} color="var(--accent)" />
                  </li>
                ))}
              </ul>
              {standInNote && <p className="form-hint">{standInNote}</p>}
            </Card>
          )}
          <Card className="research-card" title={t('routesTitle')} subtitle={t('routesSubtitle')}>
            {routes.length > 0 && (
              <div className="stack">
                {shownRoutes.map((r, n) => (
                  <details key={r.key} className="overlap-row">
                    <summary>
                      <Identity
                        security={shownSecurities[n]}
                        detail={[t('routes', { count: r.routes.length }), shownListings[n]].filter(Boolean).join(', ')}
                      />
                      <strong className="num">{format(r.value)}</strong>
                    </summary>
                    <ul className="route-list">
                      {r.routes.map((route, i, all) => (
                        <li key={`${route.holding.key}:${i}`}>
                          <Identity
                            security={route.holding}
                            size={24}
                            title={
                              <button
                                className="text-button"
                                onClick={() => navigate('investments', 'holding', { key: route.holding.key })}
                              >
                                {route.kind === 'direct'
                                  ? t('direct', { name: route.holding.symbol || route.name })
                                  : t('through', { name: route.holding.symbol || route.name })}
                              </button>
                            }
                            detail={[
                              // Two funds with one ticker on different listings: the listing tells them apart.
                              listingsToTell(all.map(other => other.holding))[i],
                              route.standIn && t(route.standIn === 'similar' ? 'routeSimilar' : 'routeSame'),
                              route.asOf && t('factsFrom', { date: shortDate(route.asOf) }),
                            ]
                              .filter(Boolean)
                              .join(', ')}
                          />
                          <span className="num">{format(route.value)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
                {!allRoutes && routes.length > ROUTES_SHOWN && (
                  <Button variant="secondary" onClick={() => setAllRoutes(true)}>
                    {t('showAll', { count: routes.length })}
                  </Button>
                )}
              </div>
            )}
            <p className="form-hint">
              {[
                data.overlapCoverage.funds ? t('compared', { count: data.overlapCoverage.funds }) : t('noContents'),
                data.overlapCoverage.unchecked > 0 && t('unchecked', { count: data.overlapCoverage.unchecked }),
                t('unreported'),
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          </Card>
        </div>
      )}
      {holdings.some(h => ['ETF', 'Fund'].includes(h.assetClass) && h.facts) && (
        <Card className="research-card" title={t('chargesTitle')} subtitle={t('chargesSubtitle')}>
          {data.annualCost !== null ? (
            <p className="usual-summary">
              <Trans
                t={t}
                i18nKey="chargesSummary"
                values={{ charged: format(data.charged) }}
                components={[
                  <strong key="cost" className="num">
                    {format(data.annualCost)}
                  </strong>,
                ]}
              />
              {data.unrated > 0 && ` ${t('unrated', { amount: format(data.unrated) })}`}
            </p>
          ) : (
            <p>{t('noRates')}</p>
          )}
          <p className="form-hint">{t('chargesNote')}</p>
          {data.annualCost !== null && data.charged > 0 && (
            <p className="form-hint">
              {t('illustration', {
                amount: format(data.charged * (1 - Math.pow(1 - data.annualCost / data.charged, 10))),
              })}
            </p>
          )}
        </Card>
      )}
      {statements.map(a => (
        <DerivedHistory key={a.id} account={a} />
      ))}
      {editing && <InstrumentEditor holding={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
