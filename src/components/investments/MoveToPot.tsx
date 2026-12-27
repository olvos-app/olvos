// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Moving one fund kept by hand into a pension pot: what moves is shown first, then the same entries move as entered.
import '../../i18n/text/addholding';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { moveHolding, type MovePreview, movePreview } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog, ReadFailed } from '../ui/ui';

export function MoveToPot({
  accountId,
  symbol,
  currency,
  onClose,
}: {
  accountId: string;
  symbol: string;
  currency: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('addholding');
  const { reload } = useData();
  const { format, units } = usePreferences();
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [pots, setPots] = useState<MovePreview['pots']>([]);
  // Null until the person picks: then a reread never changes the pot they chose.
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // A move whose answer never came: it may have happened, so nothing more is offered here.
  const [unsure, setUnsure] = useState(false);

  const choice = picked ?? pots[0]?.id ?? 'new';
  const load = () => {
    setFailed(false);
    // While it is read again, nothing old can be confirmed.
    setPreview(null);
    movePreview({ accountId, symbol, currency })
      .then(shown => {
        setPreview(shown);
        setPots(shown.pots);
        setPicked(was => (was && was !== 'new' && !shown.pots.some(p => p.id === was) ? null : was));
      })
      .catch(() => setFailed(true));
  };
  useEffect(load, [accountId, symbol, currency]);

  async function move() {
    if (!preview) return;
    if (choice === 'new' && !name.trim()) return setError(t('errors.potName'));
    setSaving(true);
    setError('');
    try {
      await moveHolding({
        accountId,
        symbol,
        currency,
        revision: preview.revision,
        pot: choice === 'new' ? { name } : { id: choice },
      });
    } catch (e) {
      const status = (e as { status?: number }).status;
      setSaving(false);
      if (status === 0 || (status ?? 500) >= 500) {
        // No clear answer: it may have moved. Nothing is sent again; the figures are read back instead.
        setPreview(null);
        setUnsure(true);
        setError(t('move.unsure'));
        void reload().catch(() => undefined);
        return;
      }
      setError((e as Error).message);
      // Refused: what moves may have changed, so it is read again and the next try is on what is shown.
      load();
      return;
    }
    // It moved: a failed refresh of the figures afterwards doesn't undo that, so the dialog closes either way.
    await reload().catch(() => undefined);
    onClose();
  }

  return (
    <Dialog title={t('move.title')} onClose={onClose}>
      {unsure ? null : failed ? (
        <ReadFailed what={t('move.what')} onRetry={load} />
      ) : !preview ? (
        <p className="muted" aria-busy="true">
          {t('move.reading')}
        </p>
      ) : (
        <>
          <p className="muted">{t('move.explain', { from: preview.from.name })}</p>
          <dl className="move-facts">
            <div>
              <dt>{t('move.entries')}</dt>
              <dd>
                {t('move.buys', { count: preview.buys })}
                {preview.sales > 0 && `, ${t('move.sales', { count: preview.sales })}`}
                {preview.prices > 0 && `, ${t('move.prices', { count: preview.prices })}`}
              </dd>
            </div>
            <div>
              <dt>{t('move.units')}</dt>
              <dd className="num">{units(preview.units, 12)}</dd>
            </div>
            <div>
              <dt>{t('move.paid')}</dt>
              <dd className="num">{format(Number(preview.paid), currency)}</dd>
            </div>
            {preview.firstDate && (
              <div>
                <dt>{t('move.dates')}</dt>
                <dd>
                  {preview.firstDate === preview.lastDate
                    ? shortDate(preview.firstDate)
                    : `${shortDate(preview.firstDate)} – ${shortDate(preview.lastDate!)}`}
                </dd>
              </div>
            )}
            {(preview.payers.you > 0 || preview.payers.employer > 0) && (
              <div>
                <dt>{t('paidBy')}</dt>
                <dd>
                  {[
                    preview.payers.you && t('move.byYou', { count: preview.payers.you }),
                    preview.payers.employer && t('move.byEmployer', { count: preview.payers.employer }),
                    preview.payers.unsaid && t('move.unsaid', { count: preview.payers.unsaid }),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </dd>
              </div>
            )}
          </dl>
          <div className="form">
            <label className="plan-field">
              {t('pot')}
              <SelectField
                label={t('pot')}
                value={choice}
                onChange={setPicked}
                options={[...pots.map(p => ({ value: p.id, label: p.name })), { value: 'new', label: t('potNew') }]}
              />
            </label>
            {choice === 'new' && (
              <label className="plan-field">
                {t('potName')}
                <span className="plan-input">
                  <input
                    aria-label={t('potName')}
                    value={name}
                    maxLength={80}
                    onChange={e => setName(e.target.value)}
                    placeholder={t('potNamePlaceholder')}
                  />
                </span>
              </label>
            )}
          </div>
          <p className="form-hint">{t('move.same')}</p>
        </>
      )}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button variant="primary" disabled={saving || !preview} onClick={() => void move()}>
          {t(saving ? 'saving' : 'move.confirm')}
        </Button>
      </div>
    </Dialog>
  );
}
