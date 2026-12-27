// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The payments of a security added by hand: ex-date, pay date and amount per share.
import '../../../i18n/text/facts';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { InstrumentFacts } from '../../../lib/api';
import { currencyOptions } from '../../../lib/currencies';
import { Button } from '../../ui/primitives/button';
import { SelectField } from '../../ui/SelectField';
import { InfoTip } from '../../ui/ui';

export function PaymentFields({
  payments,
  currency,
  patch,
}: {
  payments: InstrumentFacts['payments'];
  /** What a new payment starts in: the listing's currency. */
  currency: string;
  patch: (change: Partial<InstrumentFacts>) => void;
}) {
  const { t } = useTranslation('facts');
  return (
    <div className="stack">
      <p className="form-hint">
        {t('payments.hint')} <InfoTip label={t('payments.label')}>{t('payments.more')}</InfoTip>
      </p>
      {payments.map((p, i) => (
        <fieldset key={i} className="facts-row">
          <legend>{t('payments.payment', { n: i + 1 })}</legend>
          <div className="form-row">
            <label>
              {t('payments.exDate')}
              <input
                type="date"
                value={p.exDate}
                onChange={e =>
                  patch({
                    payments: payments.map((row, n) => (n === i ? { ...row, exDate: e.target.value } : row)),
                  })
                }
              />
            </label>
            <label>
              {t('payments.payDate')}
              <input
                type="date"
                value={p.payDate}
                onChange={e =>
                  patch({
                    payments: payments.map((row, n) => (n === i ? { ...row, payDate: e.target.value } : row)),
                  })
                }
              />
            </label>
            <label>
              {t('payments.perShare')}
              <input
                inputMode="decimal"
                value={p.perShare}
                onChange={e =>
                  patch({
                    payments: payments.map((row, n) => (n === i ? { ...row, perShare: e.target.value } : row)),
                  })
                }
              />
            </label>
            <label>
              {t('payments.currency')}
              <SelectField
                label={t('payments.currencyLabel', { n: i + 1 })}
                value={p.currency}
                onChange={currency =>
                  patch({ payments: payments.map((row, n) => (n === i ? { ...row, currency } : row)) })
                }
                options={currencyOptions()}
              />
            </label>
          </div>
          <Button variant="ghost" type="button" onClick={() => patch({ payments: payments.filter((_, n) => n !== i) })}>
            <Trash2 size={14} /> {t('payments.remove', { n: i + 1 })}
          </Button>
        </fieldset>
      ))}
      <Button
        variant="secondary"
        type="button"
        onClick={() => patch({ payments: [...payments, { exDate: '', payDate: '', perShare: '', currency }] })}
      >
        <Plus size={15} /> {t('payments.add')}
      </Button>
    </div>
  );
}
