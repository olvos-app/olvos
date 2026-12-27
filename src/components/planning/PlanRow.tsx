// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One line of the investment plan: what it buys, when, and this month's choices.
import '../../i18n/text/monthly';

import { Check, Pencil } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate } from '../../../shared/core/period.mjs';
import { EVERY } from '../../../shared/planning/monthly.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { logPlanLine, type PlanLine, recordPlanBuy } from '../../lib/api';
import { continued, shortDate } from '../../lib/model';
import { cadence, roundIn, type T } from '../../lib/planText';
import { CopiedAvatar, HoldingAvatar } from '../identity/Avatar';
import { AddHolding } from '../investments/AddHolding';
import { useCopied } from '../ui/copied';
import { NumberInput } from '../ui/NumberInput';
import { Button } from '../ui/primitives/button';

/** How long until a waiting line trades: buys turned into days, weeks or months. */
function waitFor(t: T, row: PlanLine) {
  const count = (row.buysToTrade ?? 0) * (row.every === 'fortnight' ? 2 : (row.interval ?? 1));
  return t(`wait.${EVERY[row.every].unit as 'day' | 'week' | 'month'}`, { count });
}

/** A line's buys whose day has come and that aren't recorded as holdings yet; the sample's can't be recorded. */
export function buysDue(row: PlanLine, sample: boolean) {
  const after = row.recorded.at(-1)?.upTo ?? '';
  return row.symbol && !row.logged && !sample
    ? row.buys.filter(b => b.amount > 0 && b.date <= localDate() && b.date > after)
    : [];
}

/** What a plan line buys, as its mark: the holding's logo, or the picture of the investor it copies. */
export function PlanLogo({ row, name }: { row?: PlanLine; name: string }) {
  const copied = useCopied()(name);
  // Picked as an investor you copy, or named like one of the portfolios you copy.
  if (!row?.symbol && (row?.assetClass === 'Copy' || copied)) {
    return <CopiedAvatar name={name} avatar={copied?.avatar} size={32} />;
  }
  return (
    <HoldingAvatar
      symbol={row?.symbol ?? null}
      name={name}
      crypto={row?.assetClass === 'Crypto'}
      isin={row?.isin}
      size={32}
    />
  );
}

export function PlanRow({
  row,
  onChange,
  currency,
  quiet = false,
  lead,
}: {
  row: PlanLine;
  onChange?: () => void;
  currency?: string;
  /** Leave out when it buys: said once above a list whose lines all buy on the same day. */
  quiet?: boolean;
  /** Something before the name: the holding's logo in a short list. */
  lead?: ReactNode;
}) {
  const { t } = useTranslation('monthly');
  const { format: formatIn } = usePreferences();
  // A line with no rate to the shown currency keeps its own figures, in its own currency.
  const format = (n: number) => formatIn(n, row.unconverted ? row.lineCurrency : undefined);
  const [editing, setEditing] = useState(false);
  const [recording, setRecording] = useState(false);
  const due = buysDue(row, useData().workspace?.demo === true);
  const dueAmount = due.reduce((s, b) => s + b.amount, 0);
  const [amount, setAmount] = useState(NaN);
  const [error, setError] = useState('');
  // A buy that is saved as a holding but not yet noted on this line: only the note is tried again, never the buy.
  const [unlinked, setUnlinked] = useState<{ upTo: string; entryId: string } | null>(null);
  const [linking, setLinking] = useState(false);
  async function record(value: number | null) {
    setError('');
    try {
      await logPlanLine(row.id, value);
      setEditing(false);
      onChange?.();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function link(buy: { upTo: string; entryId: string }) {
    setLinking(true);
    try {
      await recordPlanBuy(row.id, buy.upTo, buy.entryId);
      setUnlinked(null);
      onChange?.();
    } catch {
      setUnlinked(buy);
    } finally {
      setLinking(false);
    }
  }
  const why =
    row.action === 'invest'
      ? row.logged
        ? t('row.enteredInvest', { amount: format(row.planned) })
        : row.reserve + row.available > row.monthly && row.available > row.monthly
          ? t('row.fromReserve', { amount: format(row.available - row.monthly) })
          : null
      : row.logged
        ? t('row.enteredNothing', { amount: format(row.planned) })
        : row.monthly > 0
          ? row.buysToTrade
            ? t('row.towardMinimumNext', {
                available: format(row.available),
                minimum: format(row.minTrade),
                wait: waitFor(t, row),
              })
            : t('row.towardMinimum', { available: format(row.available), minimum: format(row.minTrade) })
          : t('row.noAmount');
  return (
    <div className={`plan-row${lead ? ' with-lead' : ''}${onChange ? '' : ' plan-row-short'}`}>
      {lead}
      <span className="plan-row-what">
        <strong>{row.name}</strong>
        {!quiet && (
          <small className="plan-cadence">
            {cadence(t, row)}
            {(row.every !== 'month' || (row.interval ?? 1) > 1) &&
              `, ${continued(t('row.perBuy', { amount: format(row.perBuy), count: row.buys.length }))}`}
          </small>
        )}
        {why && <small>{why}</small>}
        {row.recorded.length > 0 && (
          <small className="plan-recorded">
            {t('row.recordedUpTo', { date: shortDate(row.recorded.at(-1)!.upTo) })}
          </small>
        )}
      </span>
      <span className="plan-row-action">
        {/* A plan, not an outcome: in plain ink, with gain and loss colours kept for what happened. */}
        {!onChange && row.action === 'invest' ? (
          // A short list under "planned this month": the amount alone, the word kept for a screen reader.
          <strong className="num">
            <span className="sr-only">{t('row.invest', { amount: format(row.amount) })}</span>
            <span aria-hidden="true">{format(row.amount)}</span>
          </strong>
        ) : (
          <strong className="num">
            {row.action === 'invest'
              ? t('row.invest', { amount: format(row.amount) })
              : t('row.keep', { amount: format(row.reserveOut) })}
          </strong>
        )}
        {onChange && due.length > 0 && !unlinked && !linking && (
          <Button variant="secondary" size="sm" onClick={() => setRecording(true)}>
            <Check size={14} /> {t('row.recordBought', { amount: format(dueAmount) })}
          </Button>
        )}
        {onChange && !editing && row.logged && (
          <button className="text-button" onClick={() => void record(null)}>
            {t('row.backToPlan')}
          </button>
        )}
        {onChange && !editing && !row.logged && (
          <button
            type="button"
            className="icon-btn"
            aria-label={t('row.somethingElse')}
            title={t('row.somethingElse')}
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} />
          </button>
        )}
      </span>
      {unlinked && (
        <p className="read-failed" role="alert">
          {t('row.unlinked')}{' '}
          <button type="button" className="text-button" disabled={linking} onClick={() => void link(unlinked)}>
            {t('row.linkAgain')}
          </button>
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {recording && (
        <AddHolding
          initial={{
            symbol: row.symbol!,
            name: row.name,
            kind: row.assetClass ?? 'Stock',
            exchange: null,
            currency: row.symbolCurrency,
          }}
          // In the currency the line is bought in, as the buy was made.
          prefill={{
            amount: row.toLine ? roundIn(dueAmount * row.toLine, row.lineCurrency ?? '') : dueAmount,
            currency: row.toLine || row.unconverted ? (row.lineCurrency ?? currency ?? '') : (currency ?? ''),
            date: due.at(-1)!.date,
          }}
          onSaved={entryId => void link({ upTo: due.at(-1)!.date, entryId })}
          onClose={() => setRecording(false)}
        />
      )}
      {editing && (
        <form
          className="plan-row-edit"
          onSubmit={e => {
            e.preventDefault();
            // A blank field is nothing invested; text that isn't a number is held by the field, never 0.
            void record(Number.isFinite(amount) ? amount : 0);
          }}
        >
          <label className="plan-field">
            {t('row.investedQuestion', { name: row.name })}
            <span className="plan-input">
              <NumberInput
                autoFocus
                aria-label={t('row.investedIn', { name: row.name })}
                value={amount}
                onValue={setAmount}
                placeholder="0"
              />
              {/* Recorded in the currency the line is bought in, like its own amounts. */}
              {row.lineCurrency && <span>{row.lineCurrency}</span>}
            </span>
          </label>
          <Button variant="primary">{t('row.save')}</Button>
          <Button variant="secondary" type="button" onClick={() => setEditing(false)}>
            {t('row.cancel')}
          </Button>
          <p className="hint">{t('row.recordHint')}</p>
        </form>
      )}
    </div>
  );
}
