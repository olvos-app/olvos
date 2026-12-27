// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every held security in one searchable list, with how it was recognised and where its facts come from.
import '../../i18n/text/settings';

import { ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import { getHoldingFeeds, type HoldingFeed, peek } from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';
import { byValue, combinedHoldings, type Holding } from '../../lib/investments';
import { shortDate } from '../../lib/model';
import { HoldingAvatar } from '../identity/Avatar';
import { SectionHeading } from '../ui/SectionHeading';
import { SelectField } from '../ui/SelectField';
import { TableTools } from '../ui/TableTools';

const PAGE = 25;
const ALL = 'all';

/** The text a search matches: name, symbol, ISIN and exchange. */
const haystack = (h: Holding) => [h.name, h.symbol, h.isin, h.exchange].filter(Boolean).join(' ').toLowerCase();

export function Securities() {
  const { t } = useTranslation('settings');
  const model = useModel();
  const { format } = usePreferences();
  const { navigate } = useRoute();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState(ALL);
  const [page, setPage] = useState(0);
  const feeds = useRead(
    () => getHoldingFeeds().then(result => result.feeds),
    [],
    () => peek<{ feeds: HoldingFeed[] }>('holdings/feeds', {})?.feeds ?? null,
  ).data;
  const held = useMemo(
    () =>
      combinedHoldings(model.investments, model.insightsFor, model.value)
        .filter(h => h.positions > 0)
        .sort((a, b) => byValue(a, b) || a.name.localeCompare(b.name)),
    [model],
  );
  const kinds = [...new Set(held.map(h => h.assetClass))].sort();
  const needle = query.trim().toLowerCase();
  const shown = held.filter(h => (kind === ALL || h.assetClass === kind) && (!needle || haystack(h).includes(needle)));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);
  useEffect(() => setPage(0), [needle, kind]);
  // One symbol can be linked in several currencies: a holding's own listing decides, where its currency is known.
  const feedFor = (h: Holding) =>
    feeds?.find(
      f =>
        f.symbol === h.symbol &&
        (h.listings ?? []).every(l => l.symbol !== f.symbol || !l.currency || l.currency === f.currency),
    );
  const matched = (h: Holding) =>
    h.identityConfidence === 'isin'
      ? t('securities.byIsin')
      : h.identityConfidence === 'listing'
        ? t('securities.byListing')
        : t('securities.bySource');
  return (
    <section className="card settings-card">
      <SectionHeading>{t('securities.title')}</SectionHeading>
      <p className="settings-intro">{t('securities.intro')}</p>
      {!held.length ? (
        <p className="muted">{t('securities.none')}</p>
      ) : (
        <>
          <TableTools
            title={<strong>{t('securities.count', { count: held.length })}</strong>}
            search={{
              label: t('securities.search'),
              placeholder: t('securities.searchHint'),
              value: query,
              onChange: setQuery,
            }}
            filters={
              kinds.length > 1 && (
                <SelectField
                  label={t('securities.kind')}
                  value={kind}
                  onChange={setKind}
                  options={[
                    { value: ALL, label: t('securities.allKinds') },
                    ...kinds.map(k => ({ value: k, label: assetClassName(k) })),
                  ]}
                />
              )
            }
            pager={{
              label: t('securities.pages'),
              previousLabel: t('securities.previous'),
              nextLabel: t('securities.next'),
              page: at,
              pages,
              pageSize: PAGE,
              total: shown.length,
              onPage: setPage,
            }}
          />
          <div className="table-wrap">
            <table className="securities-table">
              <thead>
                <tr>
                  <th>{t('securities.security')}</th>
                  <th className="hide-sm">{t('securities.kind')}</th>
                  <th className="hide-sm">{t('securities.heldIn')}</th>
                  <th className="hide-sm">{t('securities.facts')}</th>
                  <th className="right">{t('securities.value')}</th>
                  <th aria-hidden />
                </tr>
              </thead>
              <tbody>
                {shown.slice(at * PAGE, (at + 1) * PAGE).map(h => {
                  const feed = feedFor(h);
                  const ids = [h.symbol, h.isin, h.exchange].filter(Boolean).join(', ');
                  return (
                    <tr key={h.key}>
                      <td>
                        <div className="with-avatar">
                          <HoldingAvatar
                            symbol={h.symbol}
                            name={h.name}
                            crypto={h.assetClass === 'Crypto'}
                            isin={h.isin}
                            exchange={h.exchange}
                          />
                          <div>
                            <button
                              className="securities-name"
                              onClick={() => navigate('investments', 'holding', { key: h.key })}
                              aria-label={t('securities.open', { name: h.name })}
                            >
                              <strong>{h.name}</strong>
                            </button>
                            <small className="muted securities-ids">
                              {ids}
                              {ids && ', '}
                              {matched(h)}
                            </small>
                            {feed && (
                              <small className={feed.error ? 'negative securities-feed' : 'muted securities-feed'}>
                                {feed.error
                                  ? t('securities.feedFailed')
                                  : feed.lastSuccess
                                    ? t('securities.feedChecked', { date: shortDate(feed.lastSuccess.slice(0, 10)) })
                                    : t('securities.feedSet')}
                              </small>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="hide-sm">{assetClassName(h.assetClass)}</td>
                      <td className="hide-sm muted">{h.sources.map(a => a.name).join(', ')}</td>
                      <td className="hide-sm muted">
                        {h.factsFrom === 'you'
                          ? t('securities.factsYours')
                          : h.factsFrom === 'provider'
                            ? t('securities.factsProvider')
                            : '—'}
                      </td>
                      <td className="num right">{h.value === null ? '—' : format(h.value)}</td>
                      <td className="right">
                        <ChevronRight size={15} className="muted" aria-hidden />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!shown.length && <p className="muted">{t('securities.noMatch', { query: query.trim() })}</p>}
        </>
      )}
      <p className="form-hint">{t('securities.note')}</p>
    </section>
  );
}
