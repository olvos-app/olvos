// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What an answer read, to check a figure against: each read's dates, main figures and what was left out, with the page
// that shows the same thing now. The server writes these from its own results; only what was searched for is the model's.
import '../../i18n/text/assistant';

import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { Button } from '../../components/ui/primitives/button';
import { Dialog } from '../../components/ui/ui';
import { toolName } from '../../lib/aiNames';
import type { AssistantReceipt } from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';
import { assistantSession } from '../../lib/assistantSession';
import { continued, shortDate } from '../../lib/model';
import { formatPercent } from '../../lib/numbers.mjs';

/** Where each read's figures are in Olvos. A read not named here offers no page. */
const PAGE_OF: Record<string, [page: string, sub?: string]> = {
  net_worth: ['overview'],
  net_worth_changes: ['overview'],
  accounts: ['assets'],
  holdings: ['investments'],
  investment_performance: ['investments'],
  investment_income: ['investments'],
  investment_fees: ['investments'],
  portfolio_mix: ['investments'],
  fund_overlap: ['investments'],
  contribution_limits: ['investments'],
  transactions: ['cash-flow'],
  spending: ['cash-flow'],
  spending_changes: ['cash-flow'],
  spending_events: ['cash-flow'],
  budgets: ['cash-flow'],
  upcoming_bills: ['cash-flow'],
  recurring_payments: ['cash-flow'],
  cash_flow: ['cash-flow'],
  cash_forecast: ['cash-flow'],
  goals: ['planning', 'goal'],
  monthly_plan: ['planning', 'month'],
  market_signals: ['markets'],
};

export function CheckFigures({ receipts, onClose }: { receipts: AssistantReceipt[]; onClose: () => void }) {
  const { t } = useTranslation('assistant');
  return (
    <Dialog title={t('check.title')} onClose={onClose}>
      <p className="form-hint">{t('check.about', { date: receipts[0] ? shortDate(receipts[0].readAt) : '' })}</p>
      {receipts.map((receipt, i) => (
        <Receipt key={i} receipt={receipt} />
      ))}
    </Dialog>
  );
}

function Receipt({ receipt }: { receipt: AssistantReceipt }) {
  const { t } = useTranslation('assistant');
  const { format, share } = usePreferences();
  const { navigate } = useRoute();
  const shown = (value: string | null, unit: string, currency = receipt.currency) => {
    const n = Number(value);
    if (value === null || !Number.isFinite(n)) return t('check.unknown');
    if (unit === 'share') return share(n);
    if (unit === 'percent') return formatPercent(n, 1, { sign: true });
    if (unit === 'months') return t('check.months', { count: Math.round(n * 10) / 10 });
    if (unit === 'count') return n.toLocaleString();
    return format(n, currency);
  };
  const { from, to, month, tool } = receipt;
  const when = month ?? (from && to ? t('check.period', { from: shortDate(from), to: shortDate(to) }) : '');
  const about = [
    when,
    receipt.search ? t('check.search', { text: receipt.search }) : '',
    receipt.estimate ? t('check.estimate') : '',
  ]
    .filter(Boolean)
    .map((part, i) => (i ? continued(part) : part))
    .join(', ');
  const page = Object.hasOwn(PAGE_OF, tool) ? PAGE_OF[tool] : undefined;
  const lines = [
    ...receipt.figures.map(({ key, value, unit }) => ({
      name: t(`check.figures.${key}` as 'check.figures.netWorth', { defaultValue: key }),
      value: shown(value, unit),
    })),
    ...receipt.rows.map(({ name, value, unit, currency }) => ({
      name: tool === 'portfolio_mix' ? assetClassName(name) : name,
      value: shown(value, unit, currency),
    })),
  ];
  return (
    <section className="receipt">
      <div className="receipt-head">
        <h3>{toolName(t, tool)}</h3>
        {page && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('check.openPage', { name: toolName(t, tool) })}
            onClick={() => {
              assistantSession.setOpen(false);
              navigate(page[0], page[1] ?? '');
            }}
          >
            {t('check.open')} <ArrowRight size={14} aria-hidden />
          </Button>
        )}
      </div>
      {about && <p className="receipt-when">{about}</p>}
      {receipt.rowsAre && <p className="receipt-when">{t(`check.rowsAre.${receipt.rowsAre}`)}</p>}
      {lines.length > 0 && (
        <dl>
          {lines.map((line, i) => (
            <div key={i}>
              <dt>{line.name}</dt>
              <dd>{line.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {receipt.more ? <p className="receipt-when">{t('check.more', { count: receipt.more })}</p> : null}
      {receipt.leftOut.length > 0 && (
        <details>
          <summary>{t('check.leftOut')}</summary>
          <ul>
            {receipt.leftOut.map(note => (
              <li key={note}>{note}</li>
            ))}
            {receipt.moreLeftOut ? <li>{t('check.more', { count: receipt.moreLeftOut })}</li> : null}
          </ul>
        </details>
      )}
    </section>
  );
}
