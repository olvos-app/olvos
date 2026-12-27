// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tax-year figures from saved evidence, with explicit incomplete totals and CSV export.
import '../../i18n/text/tax';

import { Download } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import { usePhone } from '../../app/useWide';
import { exportTaxReport, getTaxReport, saveFile, saveTaxSettings, type TaxMetric } from '../../lib/api';
import { factsText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { HoldingAvatar } from '../identity/Avatar';
import { PhoneRows } from '../ui/PhoneRows';
import { Button } from '../ui/primitives/button';
import { ScrollTable } from '../ui/ScrollTable';
import { SelectField } from '../ui/SelectField';
import { Card, Empty, ReadFailed, Stat } from '../ui/ui';

const METRICS = ['gains', 'losses', 'net', 'income', 'withheld', 'fees'] as const satisfies readonly TaxMetric[];

export function TaxYearReport() {
  const { navigate } = useRoute();
  const { t } = useTranslation('tax');
  const { workspace } = useData();
  const { currency, format, hidden } = usePreferences();
  const phone = usePhone();
  const [year, setYear] = useState<number>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The answer for the year and currency on screen only (useRead drops another question's answer); while a new one
  // is read or after a failed read, Export waits.
  const read = useRead(() => getTaxReport({ year, currency }), [year, currency], undefined, [workspace, revision]);
  const shown = read.data;
  const ready = read.reading || read.failed ? null : shown;
  // The years to pick from stay while another year is read or fails, so the year in question stays visible.
  const [known, setKnown] = useState(shown);
  if (shown && shown !== known) setKnown(shown);
  const years = known ? [known.year, ...known.years] : [];
  const picked = year ?? known?.year;
  const money = (value: string | null, code = currency) =>
    value === null ? t('unknown') : format(Number(value), code);
  /** When a converted total is unknown: what is known, in each account's own currency (non-zero amounts only). */
  const knownParts = (metric: TaxMetric) => {
    const byCurrency = new Map<string, number>();
    for (const account of shown?.accounts ?? []) {
      byCurrency.set(account.currency, (byCurrency.get(account.currency) ?? 0) + Number(account.summary.known[metric]));
    }
    return [...byCurrency].filter(([, value]) => value !== 0).map(([code, value]) => format(value, code));
  };
  // One line per account and reason, its holdings together: one missing rate isn't listed once per payment.
  const unknowns: { account: string; reason: string; symbols: string[] }[] = [];
  for (const row of shown?.unknowns ?? []) {
    let line = unknowns.find(u => u.account === row.account && u.reason === row.reason);
    if (!line) unknowns.push((line = { account: row.account, reason: row.reason, symbols: [] }));
    if (row.symbol && !line.symbols.includes(row.symbol)) line.symbols.push(row.symbol);
  }
  async function download() {
    if (!ready) return;
    setError('');
    setBusy(true);
    try {
      const result = await exportTaxReport({ year: ready.year, currency: ready.currency });
      await saveFile(`olvos-tax-${ready.yearFrom}-to-${ready.yearTo}.csv`, result.csv, 'text/csv');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      const days = Number(form.get('holdingDays'));
      await saveTaxSettings({
        yearStart: `${String(form.get('month')).padStart(2, '0')}-${String(form.get('day')).padStart(2, '0')}`,
        holdingDays: days === 0 ? null : days,
      });
      setYear(undefined);
      setRevision(value => value + 1);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="stack" aria-label={t('label')} aria-busy={read.reading || busy}>
      <Card
        title={t('title')}
        subtitle={t('subtitle')}
        action={
          <div className="report-actions page-actions">
            {picked !== undefined && (
              <SelectField
                label={t('year')}
                value={String(picked)}
                onChange={value => setYear(Number(value))}
                options={[...new Set([picked, ...years])].map(value => ({
                  value: String(value),
                  label: String(value),
                }))}
              />
            )}
            <Button variant="secondary" disabled={!ready || busy} onClick={() => void download()}>
              <Download size={15} /> {t('export')}
            </Button>
          </div>
        }
      >
        {error && <p role="alert">{error}</p>}
        {read.failed && <ReadFailed what={t('readWhat')} failed={read.failed} onRetry={read.retry} />}
        {!shown ? (
          !read.failed && (
            <p className="muted" role="status">
              {t('loading')}
            </p>
          )
        ) : (
          <>
            {/* The heading names the currency only when the totals are in it; otherwise the known parts are each in
                their own account's currency. */}
            <p className="muted">
              {t(METRICS.some(metric => shown.total[metric] === null) ? 'rangeParts' : 'range', {
                from: shortDate(shown.yearFrom),
                to: shortDate(shown.yearTo),
                currency: shown.currency,
              })}
            </p>
            {/* Read again for the same year: the figures below are the previous calculation until it lands. */}
            {read.reading && (
              <p className="muted" role="status">
                {t('updating')}
              </p>
            )}
            <div className="tax-summary">
              {METRICS.map(metric => (
                // A figure that isn't complete leads with what is known and says so, rather than reading "Unknown":
                // the list below names what is missing.
                <Stat
                  key={metric}
                  label={t(`metrics.${metric}`)}
                  value={
                    shown.total[metric] !== null ? money(shown.total[metric]) : knownParts(metric).join(', ') || '—'
                  }
                  info={t(`metrics.${metric}Info`)}
                  hint={
                    shown.total[metric] === null ? (
                      <span className="chip warn chip-wraps">
                        {knownParts(metric).length ? t('incomplete') : t('nothingKnown')}
                      </span>
                    ) : undefined
                  }
                />
              ))}
            </div>
            {shown.entered.length > 0 && (
              <p className="form-hint">
                {t('entered', { names: shown.entered.join(', '), count: shown.entered.length })}
              </p>
            )}
            {unknowns.length > 0 && (
              <details className="tax-unknowns">
                <summary>{t('unknowns', { count: unknowns.length })}</summary>
                <ul>
                  {unknowns.map(row => (
                    <li key={`${row.account}|${row.reason}`}>
                      {row.account}
                      {row.symbols.length ? `, ${row.symbols.join(', ')}` : ''}: {row.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <details>
              <summary>{t('settings.title')}</summary>
              <form
                className="tax-settings"
                onSubmit={event => void save(event)}
                key={`${shown.yearStart}-${shown.holdingDays}`}
              >
                <label>
                  {t('settings.month')}
                  <input
                    name="month"
                    type="number"
                    min="1"
                    max="12"
                    required
                    defaultValue={Number(shown.yearStart.slice(0, 2))}
                  />
                </label>
                <label>
                  {t('settings.day')}
                  <input
                    name="day"
                    type="number"
                    min="1"
                    max="31"
                    required
                    defaultValue={Number(shown.yearStart.slice(3))}
                  />
                </label>
                <label>
                  {t('settings.holding')}
                  <input
                    name="holdingDays"
                    type="number"
                    min="0"
                    max="36500"
                    required
                    defaultValue={shown.holdingDays ?? 0}
                  />
                  <small>{t('settings.holdingHint')}</small>
                </label>
                <Button variant="secondary" disabled={busy}>
                  {t('settings.save')}
                </Button>
              </form>
            </details>
          </>
        )}
      </Card>
      {shown && (
        <>
          <Card
            title={t('disposals.title')}
            subtitle={t('disposals.subtitle')}
            notes={shown.brokerNet ? [t('disposals.brokerNet')] : undefined}
          >
            {!shown.disposals.length ? (
              <Empty
                title={t('disposals.none')}
                actions={
                  <Button variant="secondary" onClick={() => navigate('sources')}>
                    {t('disposals.import')}
                  </Button>
                }
              >
                {t('disposals.noneText')}
              </Empty>
            ) : phone ? (
              <PhoneRows
                label={t('disposals.table')}
                rows={shown.disposals.map((row, index) => {
                  const converted = row.reporting.realisedGain !== null;
                  return {
                    key: String(index),
                    mark: <HoldingAvatar {...(row.logo ?? { symbol: null })} name={row.symbol} size={32} />,
                    name: row.symbol,
                    detail: (
                      <>
                        <span className="tax-date">{shortDate(row.date)}</span>
                        {[
                          '',
                          row.account,
                          row.optionEvent && t(`disposals.option.${row.optionEvent}`),
                          row.basisPending && t('disposals.basisPending'),
                        ]
                          .filter(part => part !== undefined && part !== false)
                          .join(', ')}
                      </>
                    ),
                    valueLabel: t('disposals.gain'),
                    // No rate to convert it: the native gain is still known, so it leads.
                    value: converted ? money(row.reporting.realisedGain) : money(row.realisedGain, row.currency),
                    note: !converted
                      ? t('disposals.notConverted')
                      : row.currency !== currency
                        ? money(row.realisedGain, row.currency)
                        : undefined,
                    facts: [
                      {
                        label: t('disposals.acquired'),
                        value: `${shortDate(row.acquired)}, ${row.method === 'broker' ? t('disposals.brokerPaired') : row.method.toUpperCase()}`,
                      },
                      { label: t('disposals.quantity'), value: hidden ? '••••' : row.quantity },
                      { label: t('disposals.basis'), value: money(row.costBasis, row.currency) },
                      { label: t('disposals.proceeds'), value: money(row.proceeds, row.currency) },
                      { label: t('disposals.period'), value: t(`disposals.${row.period ?? 'notSplit'}`) },
                    ],
                  };
                })}
              />
            ) : (
              // Scrolls sideways on a narrow screen: the box takes focus so a keyboard can scroll it too.
              <ScrollTable label={t('disposals.table')}>
                <table aria-label={t('disposals.table')}>
                  <thead>
                    <tr>
                      <th>{t('disposals.holding')}</th>
                      <th>{t('disposals.sold')}</th>
                      <th className="tax-detail">{t('disposals.acquired')}</th>
                      <th className="tax-detail">{t('disposals.quantity')}</th>
                      <th className="tax-detail num">{t('disposals.basis')}</th>
                      <th className="tax-detail num">{t('disposals.proceeds')}</th>
                      <th>{t('disposals.period')}</th>
                      <th className="num">{t('disposals.gain')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.disposals.map((row, index) => (
                      <tr key={index}>
                        <td>
                          {row.symbol}
                          <small className="muted tax-block">{row.account}</small>
                          {row.optionEvent && (
                            <small className="muted tax-block">{t(`disposals.option.${row.optionEvent}`)}</small>
                          )}
                          {row.basisPending && <small className="muted tax-block">{t('disposals.basisPending')}</small>}
                        </td>
                        <td className="tax-date">{shortDate(row.date)}</td>
                        <td className="tax-detail">
                          {shortDate(row.acquired)}
                          <small className="muted tax-block">
                            {row.method === 'broker' ? t('disposals.brokerPaired') : row.method.toUpperCase()}
                          </small>
                        </td>
                        <td className="tax-detail">{hidden ? '••••' : row.quantity}</td>
                        <td className="tax-detail num">{money(row.costBasis, row.currency)}</td>
                        <td className="tax-detail num">{money(row.proceeds, row.currency)}</td>
                        <td>
                          {t(
                            row.period === null
                              ? 'disposals.notSplit'
                              : row.period === 'shortSale'
                                ? 'disposals.shortSale'
                                : row.period === 'long'
                                  ? 'disposals.long'
                                  : 'disposals.short',
                          )}
                        </td>
                        <td className="num">
                          {row.reporting.realisedGain === null ? (
                            // No rate to convert it: the native gain is still known, so lead with it.
                            <>
                              {money(row.realisedGain, row.currency)}
                              <small className="muted tax-block">{t('disposals.notConverted')}</small>
                            </>
                          ) : (
                            <>
                              {money(row.reporting.realisedGain)}
                              {row.currency !== currency && (
                                <small className="muted tax-block">{money(row.realisedGain, row.currency)}</small>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollTable>
            )}
          </Card>
          <Card title={t('accounts.title')} subtitle={t('accounts.subtitle')}>
            {!shown.accounts.length ? (
              <Empty
                title={t('accounts.none')}
                actions={
                  <Button variant="secondary" onClick={() => navigate('assets')}>
                    {t('accounts.add')}
                  </Button>
                }
              >
                {t('accounts.noneText')}
              </Empty>
            ) : (
              // Scrolls sideways on a narrow screen: the box takes focus so a keyboard can scroll it too.
              <ScrollTable label={t('accounts.table')}>
                <table aria-label={t('accounts.table')}>
                  <thead>
                    <tr>
                      <th>{t('accounts.account')}</th>
                      <th className="num">{t('accounts.net')}</th>
                      <th className="num">{t('accounts.income')}</th>
                      <th className="tax-detail num">{t('accounts.withheld')}</th>
                      <th className="tax-detail num">{t('accounts.fees')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.accounts.map(account => (
                      <tr key={account.accountId}>
                        <td>
                          {account.name}
                          <small className="muted tax-block">
                            {factsText([
                              account.currency,
                              account.method === 'broker' ? t('disposals.brokerPaired') : account.method.toUpperCase(),
                              account.share !== null && t('accounts.share', { share: account.share }),
                              account.entered && account.active && t('accounts.entered'),
                            ])}
                          </small>
                        </td>
                        <td className="num">{money(account.summary.net, account.currency)}</td>
                        <td className="num">{money(account.summary.income, account.currency)}</td>
                        <td className="tax-detail num">{money(account.summary.withheld, account.currency)}</td>
                        <td className="tax-detail num">{money(account.summary.fees, account.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollTable>
            )}
          </Card>
        </>
      )}
    </section>
  );
}
