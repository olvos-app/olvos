// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The trade journal: how the positions closed in the period turned out. Facts from the sources, never a verdict.
import '../../i18n/text/investments';

import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { heldByTag } from '../../../shared/investments/holdingnotes.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getJournal, type JournalResult, peek } from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';
import { monthShort, monthYear } from '../../lib/dates';
import type { Holding } from '../../lib/investments';
import { continued, shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import { MiniRing } from '../charts/Mini';
import { MonthBars } from '../charts/MonthBars';
import { Bar, Card, ReadFailed, Stat, useBarWidth } from '../ui/ui';
import { useHoldingNotes, useNotesVersion } from './HoldingNotes';

type Group = { id?: string; name: string; detail: string; known: boolean; total: number };

/** One way of grouping positions: each group's result with a bar, and a line of detail under its name. */
function Groups({ title, groups, format }: { title: string; groups: Group[]; format: (n: number) => string }) {
  const max = Math.max(...groups.map(g => Math.abs(g.total)), 0);
  return (
    <div>
      <h3>{title}</h3>
      <ul className="fee-list journal-groups">
        {groups.map(g => (
          <li key={g.id ?? g.name} className="bar-row">
            <span>
              {g.name}
              <small className="muted">{g.detail}</small>
            </span>
            <strong className={`num ${toneOf(g.known ? g.total : null) ?? ''}`}>
              {g.known ? format(g.total) : '—'}
            </strong>
            <Bar value={Math.abs(g.total)} max={max} color={g.total < 0 ? 'var(--negative)' : 'var(--positive)'} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Won against lost as two bars on one scale, with the ratio; the figures stay beside them. */
function Balance({
  title,
  hint,
  ratio,
  won,
  lost,
  format,
  times,
}: {
  title: string;
  hint: string;
  ratio: number | null;
  won: { label: string; value: number };
  lost: { label: string; value: number };
  format: (n: number) => string;
  times: (n: number) => string;
}) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('investments');
  const most = Math.max(Math.abs(won.value), Math.abs(lost.value)) || 1;
  const row = (side: { label: string; value: number }, tone: 'positive' | 'negative') => (
    <li className={tone}>
      <span>{side.label}</span>
      <span className="journal-balance-track" aria-hidden="true">
        <i style={{ width: barWidth(side.value, most) }} />
      </span>
      <strong className={`num ${tone}`}>{format(side.value)}</strong>
    </li>
  );
  return (
    <section className="journal-balance-part">
      <header>
        <h4>{title}</h4>
        {ratio !== null && <strong className="num">{t('journal.toOne', { ratio: times(ratio) })}</strong>}
      </header>
      <ul>
        {row(won, 'positive')}
        {row(lost, 'negative')}
      </ul>
      <small className="muted">{hint}</small>
    </section>
  );
}

export function TradeJournal({ accountId, holdings = [] }: { accountId?: string; holdings?: Holding[] }) {
  const { t } = useTranslation('investments');
  const { period, revision } = useData();
  const { currency, format } = usePreferences();
  // A tag saved elsewhere on the page changes the results by tag.
  const notesVersion = useNotesVersion();
  const query = { from: period.start, to: period.end, accountId, currency };
  const { data, failed, retry } = useRead(
    () => getJournal(query),
    [period.start, period.end, accountId, currency],
    () => peek<JournalResult>('journal', query) ?? null,
    [revision, notesVersion],
  );
  const { notes } = useHoldingNotes();
  if (!data) {
    return failed ? (
      <Card title={t('journal.title')}>
        <ReadFailed what={t('journal.readWhat')} onRetry={retry} />
      </Card>
    ) : null;
  }
  const signed = (n: number) => format(n, undefined, { sign: true });
  const percent = (n: number) => n.toLocaleString(appLocale(), { style: 'percent', maximumFractionDigits: 0 });
  const ratio = (n: number) => n.toLocaleString(appLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  const closed = (name: string, g: { count: number; known: number; wins: number; total: number }): Group => ({
    name,
    detail: t('journal.groupCount', { count: g.count, wins: g.wins }),
    known: g.known > 0,
    total: g.total,
  });
  const held = heldByTag(holdings, notes);
  // A way of grouping is shown once it tells groups apart: one asset class or one account is no comparison.
  const lists = [
    data.tags.length > 0 && {
      title: t('journal.byTag'),
      groups: data.tags.map(g => closed(g.tag ?? t('journal.untagged'), g)),
    },
    data.spans.length > 1 && {
      title: t('journal.bySpan'),
      groups: data.spans.map(g => closed(t(`journal.span.${g.span}`), g)),
    },
    data.classes.length > 1 && {
      title: t('journal.byClass'),
      groups: data.classes.map(g => closed(g.name ? assetClassName(g.name) : t('journal.unnamed'), g)),
    },
    !accountId &&
      data.accounts.length > 1 && {
        title: t('journal.byAccount'),
        groups: data.accounts.map(g => ({ ...closed(g.name ?? t('journal.unnamed'), g), id: g.id ?? '' })),
      },
    held.length > 0 && {
      title: t('journal.heldByTag'),
      groups: held.map(g => ({
        name: g.name,
        detail:
          t('journal.heldCount', { count: g.count, value: format(g.value) }) +
          (g.unknown && g.unknown < g.count ? `, ${continued(t('journal.heldUnknown', { count: g.unknown }))}` : ''),
        known: g.unknown < g.count,
        total: g.gain,
      })),
    },
  ].filter((list): list is { title: string; groups: Group[] } => Boolean(list));
  return (
    <Card
      title={t('journal.title')}
      subtitle={data.count ? t('journal.subtitle', { count: data.count }) : t('journal.none')}
      notes={[
        t('journal.note'),
        held.length > 0 && t('journal.heldNote'),
        data.unknown.length > 0 && t('journal.unknown', { names: data.unknown.join(', ') }),
      ]}
    >
      {(data.count > 0 || lists.length > 0) && (
        <div className="stack">
          {data.count > 0 && (
            <div className="stats">
              <Stat
                label={t('journal.realised')}
                value={signed(data.total)}
                tone={toneOf(data.total)}
                hint={
                  data.averageDays !== null
                    ? t('journal.heldFor', { days: t('journal.days', { count: Math.round(data.averageDays) }) })
                    : undefined
                }
              />
              {data.winRate !== null && (
                <Stat
                  label={t('journal.winRate')}
                  value={percent(data.winRate)}
                  hint={t('journal.winRateHint', { wins: data.wins, known: data.known })}
                  visual={
                    <MiniRing
                      performance
                      percent={data.winRate * 100}
                      tone={data.winRate >= 0.5 ? 'positive' : 'negative'}
                    />
                  }
                />
              )}
            </div>
          )}
          {data.averageWin !== null && data.averageLoss !== null && (
            <div className="journal-balance">
              <Balance
                title={t('journal.winToLoss')}
                hint={t('journal.winToLossHint')}
                ratio={data.winToLoss}
                won={{ label: t('journal.averageWin'), value: data.averageWin }}
                lost={{ label: t('journal.averageLoss'), value: data.averageLoss }}
                format={signed}
                times={ratio}
              />
              <Balance
                title={t('journal.profitFactor')}
                hint={t('journal.profitFactorHint')}
                ratio={data.profitFactor}
                won={{ label: t('journal.wonAll', { count: data.wins }), value: data.averageWin * data.wins }}
                lost={{ label: t('journal.lostAll', { count: data.losses }), value: data.averageLoss * data.losses }}
                format={signed}
                times={ratio}
              />
            </div>
          )}
          {(data.best || data.worst) && (
            <p className="heatmap-facts">
              {data.best && (
                <span className="chip positive">
                  {t('journal.best', {
                    name: data.best.name,
                    amount: signed(data.best.result),
                    date: shortDate(data.best.closedAt),
                  })}
                </span>
              )}
              {data.worst && (
                <span className="chip negative">
                  {t('journal.worst', {
                    name: data.worst.name,
                    amount: signed(data.worst.result),
                    date: shortDate(data.worst.closedAt),
                  })}
                </span>
              )}
            </p>
          )}
          {lists.length > 0 && (
            <div className="fee-grid">
              {lists.map(list => (
                <Groups key={list.title} title={list.title} format={signed} groups={list.groups} />
              ))}
            </div>
          )}
          {data.months.length > 1 && (
            <MonthBars
              label={t('journal.byMonth')}
              format={signed}
              signed
              months={data.months.map(m => ({
                id: m.month,
                short: monthShort(m.month),
                long: t('journal.monthLong', { month: monthYear(m.month), count: m.count, wins: m.wins }),
                bars: [{ label: t('journal.result'), value: m.total, tone: m.total >= 0 ? 'up' : 'down' }],
              }))}
            />
          )}
        </div>
      )}
    </Card>
  );
}
