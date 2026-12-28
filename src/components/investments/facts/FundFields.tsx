// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a fund charges and holds: its holdings typed in, read from a file, or changed many at once.
import '../../../i18n/text/facts';

import { Plus, Trash2, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { parseCSV } from '../../../../shared/core/domain.mjs';
import { SECTORS } from '../../../../shared/investments/assets.mjs';
import { fundColumns } from '../../../../shared/investments/fundlists.mjs';
import type { InstrumentFacts } from '../../../lib/api';
import type { countryOptions } from '../../../lib/countries';
import { fileText } from '../../../lib/filetext';
import { Button } from '../../ui/primitives/button';
import { SelectField } from '../../ui/SelectField';
import { InfoTip } from '../../ui/ui';
import { FundImport } from './FundImport';
import { count, type FundList, ROWS } from './useFundList';

export function FundFields({
  facts,
  list,
  countries,
  patch,
  onError,
}: {
  facts: InstrumentFacts;
  list: FundList;
  countries: ReturnType<typeof countryOptions>;
  patch: (change: Partial<InstrumentFacts>) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation('facts');
  const { imported, setImported, bulk, setBulk, bulkSector, setBulkSector, rowQuery, setRowQuery } = list;
  const { shownPage, setRowPage, matching, setForShown } = list;
  const scope = rowQuery.trim()
    ? t('fund.shown', { n: count(matching.length) })
    : t('fund.all', { n: count(matching.length) });
  return (
    <div className="stack">
      <label>
        {t('fund.charge')}
        <input
          inputMode="decimal"
          value={facts.annualCharge ?? ''}
          onChange={e => patch({ annualCharge: e.target.value || null })}
          placeholder={t('fund.unknown')}
        />
      </label>
      <p className="form-hint">
        {t('fund.chargeHint')} <InfoTip label={t('fund.chargeLabel')}>{t('fund.chargeMore')}</InfoTip>
      </p>
      <label>
        {t('fund.import')}
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={async e => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              // Privacy: parsed in the tab, never uploaded; the size only bounds what the tab parses.
              if (file.size > 10_000_000) throw Error(t('fund.tooBig'));
              const text = await fileText(file);
              // Issuer files can open with a line or two about the fund, so look past the first line.
              const head = text.split(/\r?\n/, 10).join('\n');
              const delimiter = head.split(';').length > head.split(',').length ? ';' : ',';
              const lines: number[] = [];
              const rows = parseCSV(text, delimiter, lines);
              setImported({ ...fundColumns(rows), rows, lines });
              onError('');
            } catch (error) {
              setImported(null);
              onError((error as Error).message);
            } finally {
              e.target.value = '';
            }
          }}
        />
      </label>
      <p className="form-hint">{t('fund.importHint')}</p>
      {imported && <FundImport facts={facts} list={list} imported={imported} patch={patch} />}
      {facts.constituents.length > ROWS && (
        <div className="toolbar">
          <label className="search">
            <input
              aria-label={t('fund.search')}
              placeholder={t('fund.search')}
              value={rowQuery}
              onChange={e => {
                setRowQuery(e.target.value);
                setRowPage(0);
              }}
            />
          </label>
          <span className="grow" />
          <span className="muted">
            {t('fund.range', {
              from: Math.min(shownPage * ROWS + 1, matching.length),
              to: Math.min((shownPage + 1) * ROWS, matching.length),
              total: matching.length,
            })}
          </span>
          <Button
            variant="secondary"
            type="button"
            disabled={shownPage === 0}
            onClick={() => setRowPage(shownPage - 1)}
          >
            {t('fund.previous')}
          </Button>
          <Button
            variant="secondary"
            type="button"
            disabled={(shownPage + 1) * ROWS >= matching.length}
            onClick={() => setRowPage(shownPage + 1)}
          >
            {t('fund.next')}
          </Button>
        </div>
      )}
      {facts.constituents.length > 1 && matching.length > 0 && (
        // One change for every holding the search shows (or all of them), instead of one row at a time.
        <div className="bulk-edit" role="group" aria-label={t('fund.changeShown')}>
          <input
            aria-label={t('fund.sectorToSet')}
            placeholder={t('fund.sector')}
            list="fund-sector-suggestions"
            maxLength={100}
            value={bulkSector}
            onChange={e => setBulkSector(e.target.value)}
          />
          <datalist id="fund-sector-suggestions">
            {SECTORS.map(sector => (
              <option key={sector} value={sector} />
            ))}
          </datalist>
          <Button
            variant="secondary"
            type="button"
            disabled={!bulkSector.trim()}
            onClick={() => {
              setForShown('sector', bulkSector.trim(), t('fund.sectorSet', { scope }));
              setBulkSector('');
            }}
          >
            {t('fund.setSector', { scope })}
          </Button>
          <SelectField
            label={t('fund.setCountry', { scope })}
            value=""
            placeholder={t('fund.countryFor', { scope })}
            onChange={value => {
              const code = value === 'unknown' ? '' : value;
              setForShown('country', code, t('fund.countrySet', { scope }));
            }}
            options={countries}
          />
        </div>
      )}
      {bulk && bulk.after === facts.constituents && (
        <p className="notice info" role="status">
          {bulk.note}
          <button
            type="button"
            className="text-button"
            aria-label={t('fund.undoShown')}
            onClick={() => {
              patch({ constituents: bulk.before });
              setBulk(null);
            }}
          >
            <Undo2 size={13} /> {t('undo')}
          </button>
        </p>
      )}
      {matching.slice(shownPage * ROWS, (shownPage + 1) * ROWS).map(({ c, i }) => (
        <fieldset key={i} className="facts-row">
          <legend>{t('fund.holding', { n: i + 1 })}</legend>
          <div className="form-row">
            {(['name', 'isin', 'sector', 'country', 'weight'] as const).map(field => {
              const set = (value: string) =>
                patch({
                  constituents: facts.constituents.map((row, n) => (n === i ? { ...row, [field]: value } : row)),
                });
              if (field === 'country') {
                return (
                  <label key={field}>
                    {t('fund.country')}
                    {/* Chosen by name; the code stays in the data. An imported non-country code
                                  still shows, so it can be corrected. */}
                    <SelectField
                      label={t('fund.countryOf', { n: i + 1 })}
                      value={c.country || 'unknown'}
                      onChange={value => set(value === 'unknown' ? '' : value)}
                      options={
                        !c.country || countries.some(o => o.value === c.country)
                          ? countries
                          : [{ value: c.country, label: t('fund.notCode', { code: c.country }) }, ...countries]
                      }
                    />
                  </label>
                );
              }
              return (
                <label key={field}>
                  {t(`fund.${field}`)}
                  <input
                    value={c[field]}
                    onChange={e => set(field === 'isin' ? e.target.value.toUpperCase() : e.target.value)}
                  />
                </label>
              );
            })}
          </div>
          <Button
            variant="ghost"
            type="button"
            onClick={() => patch({ constituents: facts.constituents.filter((_, n) => n !== i) })}
          >
            <Trash2 size={14} /> {t('fund.remove', { n: i + 1 })}
          </Button>
        </fieldset>
      ))}
      <Button
        variant="secondary"
        type="button"
        onClick={() => {
          patch({
            constituents: [...facts.constituents, { name: '', isin: '', sector: '', country: '', weight: '' }],
          });
          // The new row is empty and last: shown whatever the search and page were.
          setRowQuery('');
          setRowPage(Math.floor(facts.constituents.length / ROWS));
        }}
      >
        <Plus size={15} /> {t('fund.add')}
      </Button>
    </div>
  );
}
