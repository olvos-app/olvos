// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fund's holdings read from a file, before they are used: which column is which, what is ready and what is left out.
import '../../../i18n/text/facts';

import { useTranslation } from 'react-i18next';

import { FUND_FIELDS } from '../../../../shared/investments/fundlists.mjs';
import type { InstrumentFacts } from '../../../lib/api';
import { formatNumber } from '../../../lib/numbers.mjs';
import { Button } from '../../ui/primitives/button';
import { SelectField } from '../../ui/SelectField';
import { count, type FundList, type Imported } from './useFundList';

const REQUIRED = ['name', 'weight'];
type FundField = 'name' | 'weight' | 'isin' | 'sector' | 'country';

export function FundImport({
  facts,
  list,
  imported,
  patch,
}: {
  facts: InstrumentFacts;
  list: FundList;
  imported: Imported;
  patch: (change: Partial<InstrumentFacts>) => void;
}) {
  const { t } = useTranslation('facts');
  const { review, offer, setImported, setRowQuery, setRowPage } = list;
  const sample = imported.rows[imported.header + 1] ?? [];
  return (
    <section className="notice info import-review" aria-label={t('fund.review')}>
      {/* Each field shows its column, guessed from the headings; any can be changed. */}
      <div className="import-columns" role="group" aria-label={t('fund.columns')}>
        {(FUND_FIELDS as FundField[]).map(field => {
          const at = imported.mapping[field];
          const required = REQUIRED.includes(field);
          const name = t(`fields.${field}`);
          return (
            <label key={field}>
              {name}
              <SelectField
                label={t('fund.column', { field: name })}
                value={at >= 0 ? String(at) : required ? '' : 'none'}
                placeholder={t('fund.chooseColumn')}
                onChange={value =>
                  setImported({
                    ...imported,
                    mapping: { ...imported.mapping, [field]: value === 'none' ? -1 : Number(value) },
                  })
                }
                options={[
                  ...(required ? [] : [{ value: 'none', label: t('fund.notInFile') }]),
                  ...imported.columns.map((column, i) => ({
                    value: String(i),
                    label: column,
                    hint: String(sample[i] ?? '').slice(0, 24) || undefined,
                  })),
                ]}
              />
            </label>
          );
        })}
      </div>
      {!review || !offer ? (
        <p>
          <strong>{t('fund.chooseNameWeight')}</strong>
        </p>
      ) : (
        <div>
          <strong>
            {t('fund.readyRejected', {
              ready: count(review.accepted.length),
              rejected: count(review.rejected.length),
            })}
          </strong>
          {offer.left && (
            <p>
              {t('fund.limit', {
                limit: count(review.limit),
                weight: formatNumber(offer.weight, 2),
                left: count(offer.left.count),
                leftWeight: formatNumber(offer.left.weight, 2),
              })}
            </p>
          )}
          <p>
            {[
              t('fund.weightsAddUp', { weight: formatNumber(offer.weight, 2) }),
              offer.overweight
                ? t('fund.overweight')
                : t('fund.unreported', { weight: formatNumber(offer.unreported, 2) }),
              review.unplaced.length > 0 &&
                t('fund.unplaced', { count: review.unplaced.length, n: count(review.unplaced.length) }),
              facts.constituents.length > 0 && t('fund.replaces', { n: count(facts.constituents.length) }),
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
          {review.rejected.length + review.unplaced.length > 0 && (
            <ul>
              {[
                ...review.rejected.map(row => ({ line: row.line, text: `${row.name}: ${row.reason}` })),
                ...review.unplaced.map(row => ({
                  line: row.line,
                  text: t('fund.notCountry', { name: row.name, country: row.country }),
                })),
              ]
                .slice(0, 20)
                .map(row => (
                  <li key={row.line}>{t('fund.line', { line: row.line, text: row.text })}</li>
                ))}
              {review.rejected.length + review.unplaced.length > 20 && (
                <li>{t('fund.more', { n: count(review.rejected.length + review.unplaced.length - 20) })}</li>
              )}
            </ul>
          )}
        </div>
      )}
      <div className="form-actions">
        <Button variant="secondary" type="button" onClick={() => setImported(null)}>
          {t('fund.discard')}
        </Button>
        {offer && (
          <Button
            variant="primary"
            type="button"
            disabled={offer.overweight || !offer.accepted.length}
            onClick={() => {
              patch({ constituents: offer.accepted });
              setImported(null);
              setRowQuery('');
              setRowPage(0);
            }}
          >
            {offer.left
              ? t('fund.keepLargest', { n: count(offer.accepted.length) })
              : t('fund.useHoldings', { n: count(offer.accepted.length) })}
          </Button>
        )}
      </div>
    </section>
  );
}
