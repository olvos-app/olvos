// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: the catalogue of connectors, by what people look for.
import '../../i18n/text/sources';

import { ChevronRight, FileSpreadsheet, PencilLine, PiggyBank, Search } from 'lucide-react';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { ProviderAvatar } from '../../components/identity/Avatar';
import { Button } from '../../components/ui/primitives/button';
import { SelectField } from '../../components/ui/SelectField';
import { Empty, Segmented } from '../../components/ui/ui';
import { kindOf } from '../../lib/capabilities.mjs';
import { continued } from '../../lib/model';
import { authLabel, type Provider } from './shared';

// What people look for, not how a source connects: aggregators sit with the banks or brokers they reach.
export type Tab = 'bank' | 'invest' | 'crypto';

export const TABS: Tab[] = ['bank', 'invest', 'crypto'];

export function CatalogItem({ p, onPick }: { p: Provider; onPick: (p: Provider) => void }) {
  const { t } = useTranslation('sources');
  const regions =
    p.regions.length > 2 ? `${p.regions.slice(0, 2).join(', ')} +${p.regions.length - 2}` : p.regions.join(', ');
  return (
    // Named by its own text so voice control matches it; screen readers hear ", connect" at the end.
    <button className="catalog-item" onClick={() => onPick(p)}>
      <ProviderAvatar name={p.name} website={p.website} />
      <span className="grow">
        <strong>
          {p.name}
          {p.status === 'beta' && (
            <span className="chip beta" title={t('catalog.betaHint')}>
              {t('catalog.beta')}
            </span>
          )}
        </strong>
        {/* TODO(i18n): connector descriptions and setup steps are English in each manifest; give them catalogue keys
            (connectors.<id>.description) with the manifest as the fallback. */}
        <small className="clamp-2" dir="auto">
          {p.description}
        </small>
        <span className="catalog-meta">
          {regions}, {continued(authLabel(t, p.auth.type))}
        </span>
      </span>
      <ChevronRight size={16} />
      <span className="sr-only">{t('catalog.connect')}</span>
    </button>
  );
}

/** Every connector appears here automatically: tabs by what people look for, a search, and a region filter. */
export function Catalog({
  providers,
  initialTab,
  onPick,
  onManual,
  onPension,
  onCsv,
}: {
  providers: Provider[];
  initialTab?: string;
  onPick: (p: Provider) => void;
  onManual: () => void;
  onPension: () => void;
  onCsv: () => void;
}) {
  const { t } = useTranslation('sources');
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>(() => (TABS.includes(initialTab as Tab) ? (initialTab as Tab) : 'bank'));
  // Regions come from connector definitions; "Global" sources show everywhere.
  const regions = [...new Set(providers.flatMap(p => p.regions).filter(r => r !== 'Global'))].sort();
  // Every region until one is chosen: a guess from the browser language could hide the source someone came for.
  const [region, setRegion] = useState('all');
  const searching = query.trim().length > 0;
  const matching = providers.filter(
    p =>
      (searching || kindOf(p) === tab) &&
      `${p.name} ${p.description} ${p.category} ${p.regions.join(' ')}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const shown = matching
    .filter(p => region === 'all' || p.regions.includes(region) || p.regions.includes('Global'))
    .sort((a, b) => Number(a.status === 'beta') - Number(b.status === 'beta') || a.name.localeCompare(b.name));
  // The chosen region is what hides them: say so, with the way back, and keep the search.
  const regionHides = !shown.length && region !== 'all' && matching.length > 0;
  const wallets = tab === 'crypto' && !searching ? shown.filter(p => p.auth.type === 'public') : [];
  const main = shown.filter(p => !wallets.includes(p));
  return (
    <div className="catalog">
      {/* Starting without a connection comes first, so someone whose provider isn't listed never has to read the
          whole list to find it. */}
      <div className="catalog-group" role="group" aria-labelledby="catalog-without">
        <h3 id="catalog-without">{t('catalog.without')}</h3>
        <div className="catalog-grid catalog-starts">
          <button className="catalog-item" onClick={onManual}>
            <span className="source-icon">
              <PencilLine size={18} />
            </span>
            <span className="grow">
              <strong>{t('catalog.manual')}</strong>
              <small>{t('catalog.manualHint')}</small>
            </span>
            <ChevronRight size={16} />
          </button>
          {/* A pension kept by hand is funds by name in a pot, added where holdings are, not an account to type. */}
          <button className="catalog-item" onClick={onPension}>
            <span className="source-icon">
              <PiggyBank size={18} />
            </span>
            <span className="grow">
              <strong>{t('catalog.pension')}</strong>
              <small>{t('catalog.pensionHint')}</small>
            </span>
            <ChevronRight size={16} />
          </button>
          <button className="catalog-item" onClick={onCsv}>
            <span className="source-icon">
              <FileSpreadsheet size={18} />
            </span>
            <span className="grow">
              <strong>{t('catalog.file')}</strong>
              <small>{t('catalog.fileHint')}</small>
            </span>
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <h3 className="catalog-connect">{t('catalog.connect')}</h3>
      <div className="catalog-filters">
        <label className="search" style={{ maxWidth: 'none', flex: '1 1 220px' }}>
          <Search size={15} />
          <input
            aria-label={t('catalog.search')}
            placeholder={t('catalog.searchPlaceholder')}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </label>
        {regions.length > 0 && (
          <SelectField
            label={t('catalog.region')}
            value={region}
            onChange={setRegion}
            options={[{ value: 'all', label: t('catalog.allRegions') }, ...regions.map(r => ({ value: r, label: r }))]}
          />
        )}
      </div>
      {!searching && (
        <Segmented
          label={t('catalog.kind')}
          value={tab}
          // Three long names don't fit side by side on a narrow phone: one chooser there, as for longer choices.
          mobileSelect
          options={TABS.map(value => ({ value, label: t(`tabs.${value}`) }))}
          onChange={setTab}
        />
      )}
      {main.length > 0 && (
        <div className="catalog-group">
          {wallets.length > 0 && <h3>{t('catalog.exchanges')}</h3>}
          <div className="catalog-grid">
            {main.map(p => (
              <CatalogItem key={p.id} p={p} onPick={onPick} />
            ))}
          </div>
        </div>
      )}
      {wallets.length > 0 && (
        <div className="catalog-group">
          <h3>{t('catalog.wallets')}</h3>
          <div className="catalog-grid">
            {wallets.map(p => (
              <CatalogItem key={p.id} p={p} onPick={onPick} />
            ))}
          </div>
        </div>
      )}
      {regionHides ? (
        <Empty
          title={t('catalog.noneInRegion')}
          actions={
            <Button variant="secondary" onClick={() => setRegion('all')}>
              {t('catalog.showAll')}
            </Button>
          }
        />
      ) : (
        !shown.length && (
          <Empty title={t('catalog.none')}>
            <Trans
              t={t}
              i18nKey="catalog.noneHint"
              components={[
                <a
                  key="guide"
                  href={`${APP_REPOSITORY}/blob/main/docs/connectors.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                />,
              ]}
            />
          </Empty>
        )
      )}
    </div>
  );
}
