// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One list of the open questions about your data, from the shell: what needs you now, what can wait, what can't be checked.
import '../../i18n/text/inbox';
import '../../i18n/text/health';

import { CircleCheck, CircleHelp, Clock, Inbox as InboxIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { routeFromHash } from '../../../shared/app/routes.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useInboxText } from '../../app/useInboxText';
import { useKeptFocus } from '../../app/useKeptFocus';
import { useRead } from '../../app/useRead';
import { usePhone } from '../../app/useWide';
import { getInbox, type Inbox, type InboxItem, peek, respondToInbox } from '../../lib/api';
import { onOpenAttention, setInbox } from '../../lib/attention';
import { Button } from '../ui/primitives/button';
import { Dialog, Empty, ReadFailed } from '../ui/ui';

/** One copy is on the page at a time; it also opens when asked from elsewhere (a phone's More, Overview's next step). */
export function InboxSheet() {
  const { t } = useTranslation('inbox');
  const { t: health } = useTranslation('health');
  const { workspace, revision } = useData();
  const { currency } = usePreferences();
  const { title, detail, touches } = useInboxText();
  const { navigate } = useRoute();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [undo, setUndo] = useState<{ id: string; title: string } | null>(null);
  const [at, setAt] = useState(0);
  // After Undo, the question brought back is the one shown.
  const [back, setBack] = useState('');
  const opener = useRef<HTMLButtonElement>(null);
  // Opened from elsewhere (More on a phone, where this button isn't shown): focus goes back there on closing.
  const backTo = useRef<HTMLElement | null>(null);
  const inbox = useRead<Inbox | null>(
    () => (workspace ? getInbox(currency) : Promise.resolve(null)),
    [Boolean(workspace), currency],
    () => peek<Inbox>('inbox', { currency }) ?? null,
    [revision],
  );
  const data = inbox.data;
  const count = data?.count ?? 0;
  const close = () => {
    setOpen(false);
    setUndo(null);
    const asked = backTo.current;
    backTo.current = null;
    // What opened it can be gone (the question it stood for was answered): then the page's next step, or this button.
    requestAnimationFrame(() => {
      const next = document.querySelector<HTMLElement>('.next-step button');
      (asked?.isConnected ? asked : asked ? (next ?? opener.current) : opener.current)?.focus();
    });
  };
  const show = () => {
    setOpen(true);
    setAt(0);
    inbox.retry();
  };
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(
    () =>
      onOpenAttention('inbox', back => {
        backTo.current = back;
        showRef.current();
      }),
    [],
  );
  const { failed, retry } = inbox;
  useEffect(() => setInbox({ data, failed: Boolean(failed), retry }), [data, failed, retry]);
  async function respond(item: InboxItem, mode: 'dismiss' | 'snooze' | 'restore') {
    setBusy(true);
    setError('');
    try {
      await respondToInbox(item.id, mode, currency);
      setUndo(mode === 'restore' ? null : { id: item.id, title: title(item) });
      if (mode === 'restore') setBack(item.id);
      inbox.retry();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function follow(item: InboxItem) {
    const route = routeFromHash(item.route);
    setOpen(false);
    navigate(route.page, route.sub, route.params);
  }
  const items = data?.items ?? [];
  const now = items.filter(item => !item.wait);
  const later = items.filter(item => item.wait);
  const ordered = [...now, ...later];
  useEffect(() => {
    if (!back || !data) return;
    const list = [...data.items.filter(item => !item.wait), ...data.items.filter(item => item.wait)];
    const index = list.findIndex(item => item.id === back);
    if (index < 0) return;
    setAt(index);
    setBack('');
  }, [back, data]);
  useKeptFocus(data, '.inbox-item button, .inbox-undo button');
  const shownAt = Math.min(at, Math.max(ordered.length - 1, 0));

  // Review is the way on; setting it aside is quieter: words on a phone's one question at a time, icons down a list.
  const actions = (item: InboxItem) => {
    const aside = [
      { mode: 'snooze', name: t('later'), label: t('laterLabel', { title: title(item) }), Icon: Clock },
      { mode: 'dismiss', name: t('dismiss'), label: t('dismissLabel', { title: title(item) }), Icon: X },
    ] as const;
    return (
      <div className="alerts-actions">
        <Button variant="secondary" size="sm" onClick={() => follow(item)}>
          {t('review')}
        </Button>
        {aside.map(({ mode, name, label, Icon }) => (
          <button
            key={mode}
            className={phone ? 'text-button' : 'icon-btn'}
            disabled={busy}
            aria-label={label}
            title={name}
            onClick={() => void respond(item, mode)}
          >
            {phone ? name : <Icon size={16} />}
          </button>
        ))}
      </div>
    );
  };
  const row = (item: InboxItem) => (
    <li key={item.id} className="alerts-item inbox-item" data-key={item.key}>
      <div className="alerts-content">
        <strong>{title(item)}</strong>
        {detail(item) && <p className="muted">{detail(item)}</p>}
        {touches(item) && <p className="muted inbox-touches">{touches(item)}</p>}
        {item.reviewer !== undefined && (
          <p className="muted inbox-reviewer">
            {item.reviewer ? t('reviewer', { name: item.reviewer }) : t('reviewerAdmin')}
          </p>
        )}
        {phone && actions(item)}
      </div>
      {!phone && actions(item)}
    </li>
  );
  const group = (name: 'now' | 'wait', list: InboxItem[]) =>
    list.length > 0 && (
      <section className="inbox-group" aria-label={t(`groups.${name}`)}>
        <h3 className="inbox-heading">{t(`groups.${name}`)}</h3>
        <ul className="alerts-list">{list.map(row)}</ul>
      </section>
    );
  const unknown = (data?.unknown.length ?? 0) > 0 && (
    <section className="inbox-unknown" aria-label={t('cantCheck')}>
      <h3 className="inbox-heading">
        <CircleHelp size={15} aria-hidden /> {t('cantCheck')}
      </h3>
      <ul>
        {data!.unknown.map(u => (
          <li key={`${u.key}:${u.params?.area ?? ''}`}>
            {t(`unknown.${u.key}`, { area: u.params ? health(`areas.${u.params.area}` as never) : '' })}
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <>
      <button
        ref={opener}
        className="icon-btn alerts-bell"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('title')}
        onClick={() => {
          backTo.current = null;
          show();
        }}
      >
        <InboxIcon size={18} aria-hidden />
        {/* Named by text, not aria-label: the visible count is then part of the name it reads. */}
        <span className="sr-only">{count ? t('openCount', { count }) : t('open')}</span>
        {count > 0 && (
          <span className="alerts-count" aria-hidden="true">
            {count}
          </span>
        )}
      </button>
      {open && (
        <Dialog title={t('title')} onClose={close}>
          {error && (
            <div className="alert error" role="alert">
              <p>{error}</p>
            </div>
          )}
          {undo && (
            <p className="inbox-undo" role="status">
              {t('setAside', { title: undo.title })}{' '}
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void respond({ id: undo.id } as InboxItem, 'restore')}
              >
                {t('undo')}
              </button>
            </p>
          )}
          {inbox.failed && !data ? (
            <ReadFailed what={t('readWhat')} onRetry={inbox.retry} />
          ) : !data ? (
            <p role="status">{t('checking')}</p>
          ) : ordered.length === 0 ? (
            <>
              {data.unknown.length === 0 && (
                <Empty icon={<CircleCheck size={24} />} title={t('nothing')}>
                  {t('caughtUp')}
                </Empty>
              )}
              {unknown}
            </>
          ) : phone ? (
            // On a phone, one question at a time, with its buttons in sight.
            <>
              <p className="muted inbox-position">
                {t(ordered[shownAt].wait ? 'groups.wait' : 'groups.now')},{' '}
                {t('position', { at: shownAt + 1, count: ordered.length })}
              </p>
              <ul className="alerts-list">{row(ordered[shownAt])}</ul>
              {ordered.length > 1 && (
                <div className="inbox-pager">
                  <Button variant="secondary" disabled={shownAt === 0} onClick={() => setAt(shownAt - 1)}>
                    {t('previous')}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={shownAt === ordered.length - 1}
                    onClick={() => setAt(shownAt + 1)}
                  >
                    {t('next')}
                  </Button>
                </div>
              )}
              {unknown}
            </>
          ) : (
            <>
              {group('now', now)}
              {group('wait', later)}
              {unknown}
            </>
          )}
          {data && data.hidden > 0 && <p className="muted inbox-hidden">{t('hidden', { count: data.hidden })}</p>}
        </Dialog>
      )}
    </>
  );
}
