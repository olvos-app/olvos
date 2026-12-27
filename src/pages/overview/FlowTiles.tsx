// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What was kept this period, on the foot of Overview's panel, and the sheet it opens: money in, money out and kept as
// tiles, each with a bar that says what it is measured against (a usual month, or the money that came in).
import '../../i18n/text/overview';

import { ArrowDown, ArrowUp, ChevronRight, PiggyBank } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { formatPeriod } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useCashflowState } from '../../app/useCashflow';
import { useUsualMonth } from '../../app/useUsualMonth';
import { useWaitingSources } from '../../app/useWaitingSources';
import { LoadState } from '../../components/ui/LoadState';
import { Button } from '../../components/ui/primitives/button';
import { Dialog, PendingNote, ReadFailed } from '../../components/ui/ui';

type Tone = 'in' | 'out' | 'kept' | 'over';

/** Its length, so a long amount takes a smaller size inside a narrow tile rather than leave it. */
const chars = (value: ReactNode) =>
  ({ '--chars': typeof value === 'string' ? Math.max(6, value.length) : 10 }) as CSSProperties;

function Tile({
  name,
  tone,
  icon,
  value,
  sub,
  bar,
  note,
}: {
  name: string;
  tone: Tone;
  icon: ReactNode;
  value: ReactNode;
  sub: string;
  /** How far along, 0 to 100; left out when there is nothing to measure against. */
  bar?: number | null;
  note?: ReactNode;
}) {
  const { navigate } = useRoute();
  return (
    <li>
      <button type="button" className={`flow-tile tone-${tone}`} onClick={() => navigate('cash-flow')}>
        <span className="flow-tile-name">{name}</span>
        <span className="flow-tile-icon" aria-hidden="true">
          {icon}
        </span>
        <strong className="flow-tile-value" style={chars(value)}>
          {value}
        </strong>
        <span className="flow-tile-sub">{sub}</span>
        {bar != null && (
          <span className="flow-tile-bar" aria-hidden="true">
            <i style={{ '--fill': `${Math.min(100, Math.max(0, bar))}%` } as CSSProperties} />
          </span>
        )}
        {note && <span className="flow-tile-note">{note}</span>}
      </button>
    </li>
  );
}

/** The share as a whole percentage, bold, then what it is a share of. */
function Note({ percent, children }: { percent: number; children: ReactNode }) {
  return (
    <>
      <b>{Math.round(percent)}%</b> {children}
    </>
  );
}

function FlowTiles() {
  const { t } = useTranslation('overview');
  const { t: tc } = useTranslation('common');
  const { period } = useData();
  const { format, hidden } = usePreferences();
  const { data: m, updating, error, retry } = useCashflowState();
  const usual = useUsualMonth(period);
  const label = t('flow.tiles');
  const when = formatPeriod(period, tc('period.modes.all'));

  // Another period's figures never stand under this one's name: while it loads, or if it fails, the tiles say so.
  if (!m || updating || error) {
    return (
      <ul className="flow-tiles" aria-label={label} aria-busy={!error}>
        {error ? (
          <li className="flow-tile is-failed">
            <ReadFailed what={t('cashflow.readWhat')} onRetry={retry} />
          </li>
        ) : (
          (['in', 'out', 'kept'] as const).map(tone => (
            // Shaped like the tile that comes, its figure, bar and note held as lines, so nothing under it moves.
            <li key={tone} className={`flow-tile tone-${tone} is-loading`}>
              <span className="flow-tile-name">{t(`flow.${tone}`)}</span>
              <span className="flow-tile-icon" aria-hidden="true" />
              {/* A space keeps the figure's own line height; the grey line lies over it. */}
              <span className="flow-tile-value">
                &nbsp;
                <LoadState kind="line" label={t(`flow.${tone}`)} />
              </span>
              <span className="flow-tile-sub" aria-hidden="true">
                &nbsp;
              </span>
              <span className="flow-tile-bar" aria-hidden="true" />
              <span className="flow-tile-note" aria-hidden="true">
                <span className="loading-line" />
                <span className="loading-line flow-tile-note-second" />
              </span>
            </li>
          ))
        )}
      </ul>
    );
  }
  // A payment no rate converts is left out of the totals: they are partial, so what was kept, and every share, is
  // unknown rather than worked out from part of the money.
  const missing = m.unconverted ?? 0;
  const leftOut = missing ? t('flow.leftOut', { count: missing }) : null;
  // A usual month is Cash flow's: a finished month, against the three before it.
  const usualIn = missing ? null : (usual?.income ?? null);
  const usualOut = missing ? null : (usual?.spending ?? null);
  // Shares give a size away when amounts are hidden: the bars and percentages go with them.
  const share = (part: number, whole: number | null) => (hidden || !whole || whole <= 0 ? null : (part / whole) * 100);
  const inShare = share(m.income, usualIn);
  const outShare = share(m.spending, usualOut);
  const keptShare = !missing && m.saved >= 0 && m.savingsRate !== null && !hidden ? m.savingsRate : null;
  // How the row fits the longest figure on a phone: three across up to 11 characters, then two, then one.
  const longest = Math.max(
    ...[format(m.income), format(m.spending), missing ? t('flow.unknown') : format(Math.abs(m.saved))].map(
      text => text.length,
    ),
  );
  const size = longest > 18 ? 'longest' : longest > 11 ? 'long' : undefined;
  // Money still pending goes under its tile, as the totals are the settled money only (and Cash flow says the same).
  const pending = (value: number | null | undefined) =>
    value === 0 || value === undefined ? null : (
      <span className="pending-note">
        <PendingNote value={value} format={format} />
      </span>
    );
  return (
    <ul className="flow-tiles" aria-label={label} data-size={size}>
      <Tile
        name={t('flow.in')}
        tone="in"
        icon={<ArrowUp size={16} />}
        value={format(m.income)}
        sub={when}
        bar={inShare}
        note={
          <>
            {leftOut ??
              (inShare !== null && <Note percent={inShare}>{t('flow.ofUsualIn', { amount: format(usualIn!) })}</Note>)}
            {pending(m.pending?.income)}
          </>
        }
      />
      <Tile
        name={t('flow.out')}
        tone="out"
        icon={<ArrowDown size={16} />}
        value={format(m.spending)}
        sub={when}
        bar={outShare}
        note={
          <>
            {leftOut ??
              (outShare !== null && (
                <Note percent={outShare}>{t('flow.ofUsualOut', { amount: format(usualOut!) })}</Note>
              ))}
            {pending(m.pending?.spending)}
          </>
        }
      />
      <Tile
        name={missing || m.saved >= 0 ? t('flow.kept') : t('flow.over')}
        tone={missing || m.saved >= 0 ? 'kept' : 'over'}
        icon={<PiggyBank size={16} />}
        value={missing ? t('flow.unknown') : format(Math.abs(m.saved))}
        sub={when}
        bar={keptShare}
        note={leftOut ?? (keptShare !== null && <Note percent={keptShare}>{t('flow.ofIn')}</Note>)}
      />
    </ul>
  );
}

/** What was kept this period and its share of the money that came in; pressing it opens money in, out and kept. */
export function KeptLine() {
  const { t } = useTranslation('overview');
  const { t: tc } = useTranslation('common');
  const { workspace, period } = useData();
  const { format, hidden } = usePreferences();
  const { navigate } = useRoute();
  const waiting = useWaitingSources();
  const { data: m, updating, error, retry } = useCashflowState();
  const [open, setOpen] = useState(false);
  const when = formatPeriod(period, tc('period.modes.all'));

  // No payments yet: the one thing to do, a bank waiting to be imported said as such.
  if (!workspace?.transactionCount) {
    return (
      <button type="button" className="kept-line" onClick={() => navigate('sources')}>
        <span className="kept-line-name">{waiting ? t('cashflow.waiting') : t('cashflow.none')}</span>
        <span className="kept-line-note">{waiting ? t('cashflow.finish') : t('flow.connectHint')}</span>
      </button>
    );
  }
  if (error) {
    return (
      <div className="kept-line">
        <ReadFailed what={t('cashflow.readWhat')} onRetry={retry} />
      </div>
    );
  }
  // Another period's figure never stands under this one's name: its place is held until the new one is read.
  if (!m || updating) {
    return (
      <div className="kept-line is-loading" aria-busy="true">
        <span className="kept-line-name">{t('flow.kept')}</span>
        <strong className="kept-line-value">
          <LoadState kind="line" label={t('flow.kept')} />
        </strong>
        <span className="kept-line-bar" aria-hidden="true" />
        <span className="kept-line-note">{when}</span>
      </div>
    );
  }
  const nothing = !m.income && !m.spending && !m.unconverted && !m.pending?.income && !m.pending?.spending;
  if (nothing) {
    return (
      <button type="button" className="kept-line" onClick={() => navigate('cash-flow')}>
        <span className="kept-line-name">{t('flow.nothing')}</span>
        <span className="kept-line-note">{when}</span>
      </button>
    );
  }
  // Part of the money has no rate: what was kept, and its share, are unknown rather than worked out from the rest.
  const missing = m.unconverted ?? 0;
  const over = !missing && m.saved < 0;
  const share = !missing && !over && m.savingsRate !== null && !hidden ? m.savingsRate : null;
  const pending = [m.pending?.income, m.pending?.spending].some(value => value !== 0 && value !== undefined);
  const value = missing ? t('flow.unknown') : format(Math.abs(m.saved));
  return (
    <>
      <button type="button" className="kept-line" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="kept-line-name">
          {over ? t('flow.over') : t('flow.kept')} <ChevronRight size={14} aria-hidden="true" />
        </span>
        <strong className="kept-line-value" style={chars(value)}>
          {value}
        </strong>
        {share !== null && (
          <span className="kept-line-bar" aria-hidden="true">
            <i style={{ '--fill': `${Math.min(100, Math.max(0, share))}%` } as CSSProperties} />
          </span>
        )}
        <span className="kept-line-note">
          <span>{when}</span>
          {share !== null && (
            <span>
              <Note percent={share}>{t('flow.ofIn')}</Note>
            </span>
          )}
          {missing > 0 && <span>{t('flow.leftOut', { count: missing })}</span>}
          {pending && <span>{t('flow.pending')}</span>}
        </span>
      </button>
      {open &&
        createPortal(
          <Dialog title={t('flow.detail', { period: when })} onClose={() => setOpen(false)}>
            <FlowTiles />
            <p className="flow-sheet-foot">
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  navigate('cash-flow');
                }}
              >
                {t('flow.cashFlow')}
              </Button>
            </p>
          </Dialog>,
          document.body,
        )}
    </>
  );
}
