// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a headline figure is made of, opened by pressing it: one sentence first, then each account with how its value
// is known, and what is left out and why. The parts come from shared/app/explain.mjs, by the figure's own rules.
import '../../i18n/text/explain';

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { bridgePart } from '../../../shared/accounts/networthbridge.mjs';
import { netWorthParts } from '../../../shared/app/explain.mjs';
import { owned } from '../../../shared/core/domain.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import type { NetWorthPart } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import { type CashForecast, type FlowExplained, getCashflowExplained } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { LoadState } from '../ui/LoadState';
import { Dialog, ReadFailed, useBarWidth } from '../ui/ui';

type Counts = Partial<Record<'atShare' | 'converted' | 'byHand' | 'old' | 'left' | 'partial' | 'unconverted', number>>;

/** "4 accounts, 1 at your share, 1 valued by hand. 1 left out." Only the counts that aren't zero. */
function useSummary() {
  const { t } = useTranslation('explain');
  return (accounts: number, counts: Counts) => {
    if (!accounts && !counts.left) return t('summary.none');
    const first = [t('summary.accounts', { count: accounts })];
    for (const key of ['atShare', 'converted', 'byHand', 'old', 'partial'] as const) {
      if (counts[key]) first.push(t(`summary.${key}`, { count: counts[key] }));
    }
    const then = (['left', 'unconverted'] as const)
      .filter(key => counts[key])
      .map(key => t(`summary.${key}`, { count: counts[key]! }));
    return [`${first.join(', ')}.`, ...then.map(s => `${s[0].toUpperCase()}${s.slice(1)}.`)].join(' ');
  };
}

function Row({
  name,
  meta,
  value,
  max,
  format,
  out = false,
}: {
  name: string;
  meta: ReactNode;
  value: number;
  max: number;
  format: (n: number) => string;
  /** Money out: a larger amount is drawn going down. */
  out?: boolean;
}) {
  const barWidth = useBarWidth();
  const up = out ? value < 0 : value > 0;
  return (
    <div className="explain-row">
      <span>
        {name}
        {meta && <small>{meta}</small>}
      </span>
      <span className="explain-track" aria-hidden="true">
        {value !== 0 && (
          <i className={up ? 'up' : 'down'} style={{ insetInlineStart: 0, width: barWidth(Math.abs(value), max) }} />
        )}
      </span>
      <strong>{format(value)}</strong>
    </div>
  );
}

/**
 * Net worth, or one of its parts (Investments' value is the investments part): the same accounts and conversion as
 * the figure pressed. Investments' value is unknown while an account in it has no exchange rate, and so is this total.
 */
export function NetWorthExplain({ part, onClose }: { part?: NetWorthPart; onClose: () => void }) {
  const { t } = useTranslation('explain');
  const { workspace, insights } = useData();
  const { value, currency, fx, format } = usePreferences();
  const summary = useSummary();
  if (!workspace) return null;
  const accounts = part ? workspace.accounts.filter(a => bridgePart(a.kind) === part) : workspace.accounts;
  const { total, parts, left } = netWorthParts(accounts, value, { currency });
  // As Investments' value: unknown only when an account with money in it has no rate (portfolioTotal).
  const byId = new Map(accounts.map(a => [a.id, a]));
  const totalUnknown =
    part === 'investments' && left.some(l => l.reason === 'noRate' && Number(owned(byId.get(l.id)!)) !== 0);
  const max = Math.max(1, ...parts.map(p => Math.abs(p.value)));
  const counts: Counts = {
    atShare: parts.filter(p => p.share < 100).length,
    converted: parts.filter(p => p.converted).length,
    byHand: parts.filter(p => p.basis === 'hand').length,
    old: parts.filter(p => p.old).length,
    left: left.filter(l => l.reason === 'unknown' || l.reason === 'noRate').length,
  };
  // One date for every account is said once, above the list, instead of on each row.
  const days = new Set(parts.map(p => p.asOf?.slice(0, 10)));
  const shared = parts.length > 1 && days.size === 1 && !parts[0].old ? parts[0].asOf?.slice(0, 10) : undefined;
  return (
    <Dialog title={t(part === 'investments' ? 'investments.title' : 'netWorth.title')} onClose={onClose}>
      <div className="why explain-figure">
        <p className="explain-sentence">
          {summary(parts.length, counts)}
          {shared && ` ${t('sameDate', { date: shortDate(shared) })}`}
        </p>
        <div className="explain" role="list" aria-label={t('accounts')}>
          {parts.map(part => {
            const date = part.asOf ? shortDate(part.asOf.slice(0, 10)) : null;
            // As the investment pages say it: whether deposits and withdrawals are all known for the history in view.
            const kind = byId.get(part.id)?.kind;
            const cash = kind === 'Investments' || kind === 'Crypto' ? insights?.accounts[part.id]?.change : undefined;
            // What the value rests on: a price or a buy (with its own date), else where it comes from.
            const origin = part.evidence ?? (part.basis === 'source' ? 'source' : 'hand');
            // Old in what the summary names (its price, or a value with no price under it): said on its own date once.
            const ownOld =
              !!part.stale && (part.stale.kind === part.evidence || (!part.evidence && part.stale.kind === 'refresh'));
            const meta = [
              // An old value says its date once, as how long it has stood.
              shared
                ? t(`meta.${origin}Undated`)
                : date
                  ? t(`meta.${origin}`, {
                      date: ownOld ? t('meta.old', { date }) : date,
                    })
                  : t('meta.noDate'),
              // Something else under it is old: said with its own kind and date, never pinned on a fresh price.
              part.stale && !ownOld
                ? t(`meta.stale.${part.stale.kind as 'typed' | 'quoted' | 'refresh'}`, {
                    date: shortDate(part.stale.date),
                  })
                : null,
              part.share < 100 ? t('meta.share', { share: part.share }) : null,
              // The rates' date is said once, at the foot.
              part.converted
                ? fx?.date
                  ? t('meta.convertedPlain', { currency: part.currency })
                  : t('meta.convertedToday', { currency: part.currency })
                : null,
              part.atCost && part.evidence !== 'cost' ? t('meta.atCost') : null,
              cash && !cash.cashMovementsComplete ? t('meta.cashPartial') : null,
            ].filter(Boolean);
            return (
              <div role="listitem" key={part.id}>
                <Row name={part.name} meta={meta.join(', ')} value={part.value} max={max} format={n => format(n)} />
              </div>
            );
          })}
          <div className="explain-row total">
            <span>{t('total')}</span>
            <span />
            <strong>{totalUnknown ? t('unknownTotal') : format(total)}</strong>
          </div>
        </div>
        {left.length > 0 && (
          <section className="explain-left" aria-label={t('left')}>
            <h3>{t('left')}</h3>
            <ul>
              {left.map(l => (
                <li key={l.id}>
                  <span>{l.name}</span>
                  <small>{t(`reason.${l.reason as 'hidden'}`, { currency: 'currency' in l ? l.currency : '' })}</small>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="form-hint">{fx ? t('footnoteRates', { date: shortDate(fx.date) }) : t('footnote')}</p>
      </div>
    </Dialog>
  );
}

export type FlowFigure = 'in' | 'out' | 'kept';

/** Money in, out or Kept for the page's period and account: account by account, from the server's own rules. */
export function FlowExplain({
  figure,
  accountId,
  usualMonths,
  onClose,
}: {
  figure: FlowFigure;
  accountId?: string;
  /** The months the page's "against usual" averages; each account then says what it usually is. */
  usualMonths?: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation('explain');
  const { period } = useData();
  const { currency, format } = usePreferences();
  const summary = useSummary();
  const query = { from: period.start, to: period.end, accountId, currency, usual: usualMonths };
  const read = useRead<FlowExplained>(() => getCashflowExplained(query), [JSON.stringify(query)]);
  const pick = (p: Pick<FlowExplained['parts'][number], 'income' | 'spending' | 'kept'>) =>
    figure === 'in' ? p.income : figure === 'out' ? p.spending : p.kept;
  const body = (() => {
    if (read.failed && !read.data) return <ReadFailed what={t('readWhat')} onRetry={read.retry} />;
    if (!read.data) return <LoadState label={t('readWhat')} />;
    const { parts, left } = read.data;
    // What each account usually is, where the page compares with a usual month.
    const usualOf = new Map((read.data.usual ?? []).map(u => [u.id, pick(u)]));
    // An account with nothing in this figure says nothing (Money in lists where money came in), unless it usually has.
    const shown = parts.filter(p => pick(p) !== 0 || p.unconverted || Math.abs(usualOf.get(p.id) ?? 0) >= 0.005);
    // An account that usually has some but has nothing this period is named too, at nothing.
    const missing = (read.data.usual ?? [])
      .filter(u => Math.abs(pick(u)) >= 0.005 && !parts.some(p => p.id === u.id))
      .map(u => ({ id: u.id, name: u.name, usual: pick(u) }));
    const values = shown.map(pick);
    const max = Math.max(1, ...values.map(Math.abs), ...missing.map(m => Math.abs(m.usual)));
    const usualTotal = read.data.usual ? read.data.usual.reduce((sum, u) => sum + pick(u), 0) : null;
    const usually = (n: number) => t('meta.usual', { amount: format(n, undefined, { sign: figure === 'kept' }) });
    const total = values.reduce((sum, v) => sum + v, 0);
    const unconverted = parts.reduce((sum, p) => sum + p.unconverted, 0);
    const counts: Counts = {
      atShare: shown.filter(p => p.share < 100).length,
      converted: shown.filter(p => p.converted).length,
      partial: shown.filter(p => p.from).length,
      unconverted,
    };
    return (
      <>
        <p className="explain-sentence">{summary(shown.length, counts)}</p>
        <div className="explain" role="list" aria-label={t('accounts')}>
          {shown.map(part => {
            const meta = [
              t('meta.rows', { count: part.rows }),
              part.share < 100 ? t('meta.share', { share: part.share }) : null,
              part.converted ? t('meta.dayRates', { currency: part.currency }) : null,
              part.from ? t('meta.from', { date: shortDate(part.from) }) : null,
              part.unconverted ? t('meta.unconverted', { count: part.unconverted }) : null,
              usualOf.has(part.id) ? usually(usualOf.get(part.id)!) : null,
            ].filter(Boolean);
            const value = pick(part);
            return (
              <div role="listitem" key={part.id}>
                <Row
                  name={part.name}
                  meta={meta.join(', ')}
                  value={value}
                  max={max}
                  format={n => format(n, undefined, { sign: figure === 'kept' })}
                  out={figure === 'out'}
                />
              </div>
            );
          })}
          {missing.map(m => (
            <div role="listitem" key={m.id}>
              <Row
                name={m.name}
                meta={[t('meta.none'), usually(m.usual)].join(', ')}
                value={0}
                max={max}
                format={n => format(n, undefined, { sign: figure === 'kept' })}
                out={figure === 'out'}
              />
            </div>
          ))}
          <div className="explain-row total">
            <span>
              {t('total')}
              {usualTotal !== null && <small>{usually(usualTotal)}</small>}
            </span>
            <span />
            <strong>{format(total, undefined, { sign: figure === 'kept' })}</strong>
          </div>
        </div>
        {(left.transfers > 0 || left.pending > 0) && (
          <section className="explain-left" aria-label={t('outside')}>
            <h3>{t('outside')}</h3>
            <ul>
              {left.transfers > 0 && <li>{t('transfers', { count: left.transfers })}</li>}
              {left.pending > 0 && <li>{t('pending', { count: left.pending })}</li>}
            </ul>
          </section>
        )}
      </>
    );
  })();
  return (
    <Dialog title={t(`flow.${figure}`)} onClose={onClose}>
      <div className="why explain-figure">{body}</div>
    </Dialog>
  );
}

/** How many named payments the low point lists before saying how many more. */
const LISTED = 12;
const FORECAST_PARTS = ['income', 'bills', 'cards', 'loans', 'moves', 'freed'] as const;

/** The cash forecast's lowest point: from cash today, each part by that day and everyday spending, adding up to it. */
export function ForecastLowExplain({ forecast, onClose }: { forecast: CashForecast; onClose: () => void }) {
  const { t } = useTranslation('explain');
  const { format } = usePreferences();
  const reach = forecast.toLowest;
  if (!reach) return null;
  const rows = [
    ...FORECAST_PARTS.filter(part => reach.parts[part] !== 0).map(part => ({
      key: part,
      label: t(`forecast.parts.${part}`),
      value: reach.parts[part],
    })),
    ...(reach.everyday !== 0 ? [{ key: 'everyday', label: t('forecast.everyday'), value: reach.everyday }] : []),
  ];
  const max = Math.max(1, forecast.start, ...rows.map(r => Math.abs(r.value)));
  const signed = (n: number) => format(n, undefined, { sign: true });
  const date = shortDate(forecast.lowest.date);
  // With something not known, these parts lead to the lowest point of the rest, on no day that can be named.
  const { partial } = forecast;
  const items = partial ? t('forecast.itemsKnown') : t('forecast.items', { date });
  return (
    <Dialog title={partial ? t('forecast.titleKnown') : t('forecast.title')} onClose={onClose}>
      <div className="why explain-figure">
        <div className="explain" role="list" aria-label={partial ? t('forecast.titleKnown') : t('forecast.title')}>
          <div role="listitem">
            <Row name={t('forecast.start')} meta={null} value={forecast.start} max={max} format={n => format(n)} />
          </div>
          {rows.map(row => (
            <div role="listitem" key={row.key}>
              <Row name={row.label} meta={null} value={row.value} max={max} format={signed} />
            </div>
          ))}
          <div className="explain-row total">
            <span>{partial ? t('forecast.lowestKnown') : t('forecast.lowest', { date })}</span>
            <span />
            <strong>{format(forecast.lowest.balance)}</strong>
          </div>
        </div>
        {partial && <p className="muted">{t('forecast.knownOnly')}</p>}
        {reach.items.length > 0 && (
          <section className="explain-left" aria-label={items}>
            <h3>{items}</h3>
            <ul>
              {reach.items.slice(0, LISTED).map((item, i) => (
                <li key={`${item.date}-${item.name}-${i}`} className="explain-item">
                  <span>
                    {item.name}
                    <small>{shortDate(item.date)}</small>
                  </span>
                  <strong className="num">{signed(item.amount)}</strong>
                </li>
              ))}
              {reach.items.length > LISTED && <li>{t('forecast.more', { count: reach.items.length - LISTED })}</li>}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}
