// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Test a public price link before attaching it to a holding; keep failures visible without replacing good prices.
import '../../i18n/text/pricefeed';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import {
  checkHoldingFeed,
  type FeedPrice,
  getHoldingFeeds,
  type HoldingFeed,
  type PriceFeed,
  readFailure,
  saveHoldingFeed,
  testHoldingFeed,
} from '../../lib/api';
import { FEED_TEMPLATES } from '../../lib/feedTemplates';
import { shortDate } from '../../lib/model';
import { decimalText } from '../../lib/numbers.mjs';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Segmented, UndoNotice } from '../ui/ui';

export function PriceFeedForm({
  symbol,
  name,
  currency,
  held,
  onTest,
  onChange,
  onUpdated,
}: {
  symbol: string;
  name: string;
  currency: string;
  held: boolean;
  onTest: (price: FeedPrice) => void;
  onChange: (feed: PriceFeed | null) => void;
  onUpdated: () => Promise<unknown>;
}) {
  const { t } = useTranslation('pricefeed');
  const { unitPrice } = usePreferences();
  const [feed, setFeed] = useState<PriceFeed>({
    url: '',
    format: 'json',
    pricePath: 'data.nav[0].value',
    currency,
    multiplier: '1',
  });
  const [saved, setSaved] = useState<HoldingFeed | null>(null);
  // Only a link without sealed headers can be restored: header values never return to the page.
  const [removed, setRemoved] = useState<(PriceFeed & { at: number }) | null>(null);
  const [result, setResult] = useState<FeedPrice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [code, setCode] = useState('');
  const template = FEED_TEMPLATES.find(item => item.id === templateId) ?? null;
  // Header rows being typed; saved header names show without their values, which never come back.
  const [headers, setHeaders] = useState<{ name: string; value: string }[]>([]);
  const definition = (): PriceFeed => {
    const typed = headers.filter(h => h.name.trim() || h.value.trim());
    const { headers: _old, headerNames, ...rest } = feed;
    const multiplier = rest.multiplier && decimalText(rest.multiplier);
    return {
      ...rest,
      ...(multiplier ? { multiplier } : {}),
      currency,
      ...(typed.length ? { headers: typed } : headerNames?.length ? { headerNames } : {}),
    };
  };
  function fillFromTemplate() {
    if (!template || !code.trim()) return;
    change({
      pricePath: undefined,
      datePath: undefined,
      priceColumn: undefined,
      dateColumn: undefined,
      selector: undefined,
      dateSelector: undefined,
      headerNames: undefined,
      ...template.build(code.trim(), currency),
    });
    setHeaders(template.header ? [{ name: template.header.name, value: template.header.prefix ?? '' }] : []);
  }
  const showSaved = useCallback(
    (feeds: HoldingFeed[]) => {
      const entry = feeds.find(item => item.symbol === symbol && item.currency === currency) ?? null;
      setSaved(entry);
      if (entry) setFeed(entry.feed);
    },
    [symbol, currency],
  );
  useEffect(() => {
    let live = true;
    getHoldingFeeds()
      .then(response => live && showSaved(response.feeds))
      .catch(caught => {
        if (live) setError(readFailure(caught, t('readSavedError')));
      });
    return () => {
      live = false;
    };
  }, [showSaved, t]);
  /** What was tested is no longer what would be saved. */
  function untested() {
    setResult(null);
    onChange(null);
    setError('');
  }
  function change(patch: Partial<PriceFeed>) {
    if (busy) return;
    setFeed(current => ({ ...current, ...patch }));
    untested();
  }
  function changeHeaders(next: (rows: typeof headers) => typeof headers) {
    setHeaders(next);
    untested();
  }
  async function run(action: 'test' | 'save' | 'check' | 'remove') {
    setBusy(true);
    setError('');
    try {
      if (action === 'test') {
        const tested = definition();
        const found = await testHoldingFeed(tested);
        setResult(found);
        onTest(found);
        onChange(tested);
      } else if (action === 'save') {
        await saveHoldingFeed({ symbol, currency, name, feed: definition() });
        setHeaders([]);
        const found = await checkHoldingFeed({ symbol, currency });
        if ('error' in found) setError(found.error);
      } else if (action === 'check') {
        const found = await checkHoldingFeed({ symbol, currency });
        if ('error' in found) setError(found.error);
      } else {
        const previous = saved?.feed ?? null;
        await saveHoldingFeed({ symbol, currency, name, feed: null });
        setResult(null);
        onChange(null);
        setRemoved(previous && !previous.headerNames?.length ? { ...previous, at: Date.now() } : null);
      }
      if (action !== 'test') {
        showSaved((await getHoldingFeeds()).feeds);
        await onUpdated();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('readError'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="price-feed-form">
      <summary>{saved ? t('summaryLinked') : t('summary')}</summary>
      <div className="holding-form">
        {removed && (
          <UndoNotice
            key={removed.at}
            name={new URL(removed.url).hostname}
            onUndo={async () => {
              const { at: _at, ...feed } = removed;
              await saveHoldingFeed({ symbol, currency, name, feed });
              showSaved((await getHoldingFeeds()).feeds);
              await onUpdated();
            }}
            onDone={() => setRemoved(null)}
          />
        )}
        {saved?.lastPrice && (
          <p role="status">
            {t('lastPrice', {
              price: unitPrice(Number(saved.lastPrice.price), currency),
              date: shortDate(saved.lastPrice.date),
            })}
          </p>
        )}
        {saved?.lastSuccess && (
          <small className="muted">{t('lastSuccess', { date: shortDate(saved.lastSuccess) })}</small>
        )}
        {saved?.error && (
          <p className="alert error" role="alert">
            {saved.error}
          </p>
        )}
        <div className="feed-template">
          <SelectField
            label={t('template')}
            value={templateId}
            placeholder={t('templatePlaceholder')}
            onChange={id => {
              setTemplateId(id);
              const picked = FEED_TEMPLATES.find(item => item.id === id);
              if (picked) setCode(picked.start({ symbol, currency }));
            }}
            options={FEED_TEMPLATES.map(item => ({ value: item.id, label: t(`templates.${item.id}.name`) }))}
            disabled={busy}
          />
          {template && (
            <>
              <label className="plan-field">
                {t(`templates.${template.id}.code`)}
                <span className="plan-input">
                  <input
                    aria-label={t(`templates.${template.id}.code`)}
                    value={code}
                    onChange={event => setCode(event.target.value)}
                    disabled={busy}
                  />
                </span>
                <small>{t('templateTerms', { hint: t(`templates.${template.id}.hint`) })}</small>
              </label>
              <Button variant="secondary" type="button" disabled={busy || !code.trim()} onClick={fillFromTemplate}>
                {t('fillIn')}
              </Button>
            </>
          )}
        </div>
        <label className="plan-field">
          {t('url')}
          <span className="plan-input">
            <input
              aria-label={t('urlLabel')}
              type="url"
              value={feed.url}
              onChange={event => change({ url: event.target.value })}
              placeholder="https://fund.example.com/nav.json"
              disabled={busy}
            />
          </span>
        </label>
        <Segmented
          label={t('format')}
          value={feed.format}
          options={[
            { value: 'json', label: 'JSON' },
            { value: 'csv', label: 'CSV' },
            { value: 'html', label: t('webPage') },
          ]}
          onChange={value =>
            change(
              value === 'json'
                ? {
                    format: value,
                    pricePath: '',
                    datePath: '',
                    priceColumn: undefined,
                    dateColumn: undefined,
                    selector: undefined,
                    dateSelector: undefined,
                  }
                : value === 'csv'
                  ? {
                      format: value,
                      priceColumn: '',
                      dateColumn: '',
                      pricePath: undefined,
                      datePath: undefined,
                      selector: undefined,
                      dateSelector: undefined,
                    }
                  : {
                      format: value,
                      selector: '',
                      dateSelector: '',
                      pricePath: undefined,
                      datePath: undefined,
                      priceColumn: undefined,
                      dateColumn: undefined,
                    },
            )
          }
        />
        {feed.format === 'html' && (
          <>
            <label className="plan-field">
              {t('selector')}
              <span className="plan-input">
                <input
                  value={feed.selector ?? ''}
                  onChange={event => change({ selector: event.target.value })}
                  placeholder={t('selectorPlaceholder')}
                  disabled={busy}
                />
              </span>
              <small>{t('selectorHint')}</small>
            </label>
            <label className="plan-field">
              {t('dateSelector')}
              <span className="plan-input">
                <input
                  value={feed.dateSelector ?? ''}
                  onChange={event => change({ dateSelector: event.target.value })}
                  disabled={busy}
                />
              </span>
              <small>{t('dateSelectorHint')}</small>
            </label>
          </>
        )}
        {feed.format !== 'html' && (
          <>
            <label className="plan-field">
              {feed.format === 'json' ? t('pricePath') : t('priceColumn')}
              <span className="plan-input">
                <input
                  value={feed.format === 'json' ? (feed.pricePath ?? '') : (feed.priceColumn ?? '')}
                  onChange={event =>
                    change(
                      feed.format === 'json' ? { pricePath: event.target.value } : { priceColumn: event.target.value },
                    )
                  }
                  disabled={busy}
                />
              </span>
            </label>
            <label className="plan-field">
              {feed.format === 'json' ? t('datePath') : t('dateColumn')}
              <span className="plan-input">
                <input
                  value={feed.format === 'json' ? (feed.datePath ?? '') : (feed.dateColumn ?? '')}
                  onChange={event =>
                    change(
                      feed.format === 'json' ? { datePath: event.target.value } : { dateColumn: event.target.value },
                    )
                  }
                  disabled={busy}
                />
              </span>
              <small>{t('dateHint')}</small>
            </label>
          </>
        )}
        <fieldset className="feed-headers">
          <legend>{t('headers')}</legend>
          <small>{t('headersHint')}</small>
          {!headers.length &&
            feed.headerNames?.map(name => (
              <p key={name} className="muted">
                {t('headerSaved', { name })}
              </p>
            ))}
          {headers.map((h, i) => (
            <div key={i} className="feed-header-row">
              <input
                aria-label={t('headerName', { n: i + 1 })}
                value={h.name}
                placeholder="Authorization"
                onChange={event =>
                  changeHeaders(rows => rows.map((r, j) => (j === i ? { ...r, name: event.target.value } : r)))
                }
                disabled={busy}
              />
              <input
                aria-label={t('headerValue', { n: i + 1 })}
                type="password"
                autoComplete="off"
                value={h.value}
                onChange={event =>
                  changeHeaders(rows => rows.map((r, j) => (j === i ? { ...r, value: event.target.value } : r)))
                }
                disabled={busy}
              />
              <button
                type="button"
                className="text-button"
                onClick={() => changeHeaders(rows => rows.filter((_, j) => j !== i))}
                disabled={busy}
              >
                {t('remove')}
              </button>
            </div>
          ))}
          {headers.length < 5 && (
            <button
              type="button"
              className="text-button"
              onClick={() => changeHeaders(rows => [...rows, { name: '', value: '' }])}
              disabled={busy}
            >
              {feed.headerNames?.length && !headers.length ? t('replaceHeaders') : t('addHeader')}
            </button>
          )}
        </fieldset>
        <label className="plan-field">
          {t('multiplier')}
          <span className="plan-input">
            <input
              aria-label={t('multiplierLabel')}
              inputMode="decimal"
              value={feed.multiplier ?? '1'}
              onChange={event => change({ multiplier: event.target.value })}
              disabled={busy}
            />
          </span>
          <small>{t('multiplierHint', { currency })}</small>
        </label>
        {result && (
          <p role="status">
            {t('found', { price: unitPrice(Number(result.price), result.currency), date: shortDate(result.date) })}
          </p>
        )}
        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Button variant="secondary" type="button" disabled={busy || !feed.url} onClick={() => void run('test')}>
            {busy ? t('checking') : t('test')}
          </Button>
          {held && (
            <Button variant="secondary" type="button" disabled={busy || !result} onClick={() => void run('save')}>
              {t('save')}
            </Button>
          )}
          {saved && (
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void run('check')}>
              {t('checkNow')}
            </Button>
          )}
          {saved && (
            <ConfirmStep
              note={t('stopNote')}
              action={t('stop')}
              busy={busy}
              onConfirm={() => run('remove')}
              trigger={ask => (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  // Without saved headers it can be put back, so only a link that can't be is asked about.
                  onClick={saved.feed.headerNames?.length ? ask : () => void run('remove')}
                >
                  {t('stop')}
                </button>
              )}
            />
          )}
        </div>
        {!held && result && <small className="muted">{t('savedWithHolding')}</small>}
      </div>
    </details>
  );
}
