// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Quiet local notices with the shared accessible dialog and responsive bottom sheet.
import '../../i18n/text/alerts';

import {
  Activity,
  Bell,
  CalendarClock,
  CircleCheck,
  Gauge,
  Newspaper,
  PiggyBank,
  PlugZap,
  Settings2,
  TrendingUp,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { alertText } from '../../../shared/app/alerttext.mjs';
import { routeFromHash } from '../../../shared/app/routes.mjs';
import { localDate, periodRange } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useKeptFocus } from '../../app/useKeptFocus';
import { type Alert, getAlerts, respondToAlert } from '../../lib/api';
import { onOpenAttention, setAttention } from '../../lib/attention';
import { categoryName } from '../../lib/categoryName';
import { Button } from '../ui/primitives/button';
import { Dialog, Empty } from '../ui/ui';

const ICONS = {
  budget: Gauge,
  source: PlugZap,
  bill: CalendarClock,
  price: TrendingUp,
  contribution: PiggyBank,
  news: Newspaper,
  signal: Activity,
};

/** `fromMore`: this one also opens when the phone's More asks (only one copy answers). */
export function Alerts({ fromMore = false }: { fromMore?: boolean }) {
  const { t, i18n } = useTranslation('alerts');
  const { workspace, revision, setPeriod } = useData();
  const { navigate } = useRoute();
  const { hidden } = usePreferences();
  const [open, setOpen] = useState(false);
  // Safari doesn't focus a button on click, so the dialog can't find its opener: return focus to the bell ourselves.
  const bell = useRef<HTMLButtonElement>(null);
  // Opened from elsewhere (More on a phone, where the bell isn't shown): focus goes back there on closing.
  const backTo = useRef<HTMLElement | null>(null);
  const close = () => {
    setOpen(false);
    const back = backTo.current ?? bell.current;
    backTo.current = null;
    requestAnimationFrame(() => back?.focus());
  };
  useEffect(
    () =>
      fromMore
        ? onOpenAttention('alerts', back => {
            backTo.current = back;
            setOpen(true);
            setRefresh(previous => previous + 1);
          })
        : undefined,
    [fromMore],
  );
  const [items, setItems] = useState<Alert[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    let request = 0;
    const load = () => {
      const current = ++request;
      void getAlerts()
        .then(result => {
          if (!live || current !== request) return;
          setItems(result.items);
          setError('');
        })
        .catch((failure: Error) => {
          if (live && current === request) setError(failure.message);
        });
    };
    load();
    const timer = window.setInterval(load, 60000);
    window.addEventListener('focus', load);
    window.addEventListener('olvos:alerts-changed', load);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
      window.removeEventListener('olvos:alerts-changed', load);
    };
  }, [workspace, revision, refresh]);
  async function respond(alert: Alert, mode: 'dismiss' | 'snooze') {
    setBusy(true);
    try {
      await respondToAlert(alert.id, mode);
      setItems(previous => previous?.filter(item => item.id !== alert.id) ?? null);
      setRefresh(previous => previous + 1);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useKeptFocus(items, '.alerts-item button');
  function follow(alert: Alert) {
    const route = routeFromHash(alert.action.route);
    if (alert.kind === 'budget') setPeriod(periodRange('month', localDate()));
    setOpen(false);
    navigate(route.page, route.sub, route.params);
  }
  const count = error ? 0 : (items?.length ?? 0);
  useEffect(() => setAttention('alerts', count), [count]);
  return (
    <>
      <button
        ref={bell}
        className="icon-btn alerts-bell"
        aria-label={count ? t('bellCount', { count }) : t('bell')}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('title')}
        onClick={() => {
          backTo.current = null;
          setOpen(true);
          setRefresh(previous => previous + 1);
        }}
      >
        <Bell size={18} />
        {count > 0 && (
          <span className="alerts-count" aria-hidden="true">
            {count}
          </span>
        )}
      </button>
      {open && (
        <Dialog title={t('title')} onClose={close}>
          {error ? (
            <div className="alert error" role="alert">
              <p>{error}</p>
              <Button variant="secondary" onClick={() => setRefresh(previous => previous + 1)}>
                {t('tryAgain')}
              </Button>
            </div>
          ) : items === null ? (
            <p role="status">{t('checking')}</p>
          ) : items.length === 0 ? (
            <Empty icon={<CircleCheck size={24} />} title={t('nothing')}>
              {t('caughtUp')}
            </Empty>
          ) : (
            <ul className="alerts-list">
              {items.map(alert => {
                const Icon = ICONS[alert.kind];
                // A kind of alert this page doesn't know yet keeps the English it came with.
                const known = Boolean(alert.key) && i18n.exists(`alerts:items.${alert.key}.title`);
                const words = alertText(known ? alert : { ...alert, key: undefined }, (key, values) =>
                  // A budget alert is named after its category.
                  t(key as never, {
                    ...values,
                    ...(alert.kind === 'budget' && { name: categoryName(`${values?.name}`) }),
                  }),
                );
                return (
                  <li key={alert.id} className="alerts-item">
                    <Icon size={18} aria-hidden="true" />
                    <div className="alerts-content">
                      <strong>{words.title}</strong>
                      {!hidden && <p className="muted">{words.detail}</p>}
                      <div className="alerts-actions">
                        <button className="text-button" onClick={() => follow(alert)}>
                          {words.action}
                        </button>
                        <button
                          className="text-button"
                          disabled={busy}
                          aria-label={t('dismissLabel', { title: words.title })}
                          onClick={() => void respond(alert, 'dismiss')}
                        >
                          {t('dismiss')}
                        </button>
                        <button
                          className="text-button"
                          disabled={busy}
                          aria-label={t('snoozeLabel', { title: words.title })}
                          onClick={() => void respond(alert, 'snooze')}
                        >
                          {t('tomorrow')}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <button
            className="text-button alerts-settings"
            onClick={() => {
              setOpen(false);
              navigate('settings', 'alerts');
            }}
          >
            <Settings2 size={15} aria-hidden />
            {t('settings')}
          </button>
        </Dialog>
      )}
    </>
  );
}
