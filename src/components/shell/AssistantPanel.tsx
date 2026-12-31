// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The assistant beside every page: the sidebar's button (the top bar's on phones, or Shift A) opens a docked panel,
// a full-height sheet on phones.
import '../../i18n/text/assistant';

import { History, Maximize2, MessageSquarePlus, Minimize2, Sparkles, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRead } from '../../app/useRead';
import { useViewContext } from '../../app/viewContext';
import { type AiProviders, getAiProviders, peek } from '../../lib/api';
import { assistantSession, PANEL_WIDTH, useAssistantSession } from '../../lib/assistantSession';
import { NARROW } from '../../lib/breakpoints';
import { dialogStep } from '../../lib/dialogsteps';
import { readsRtl } from '../../lib/direction.mjs';
import { LoadState } from '../ui/LoadState';

// The conversation itself loads on its own, only once the panel is first opened.
const AssistantChat = lazy(() => import('../../pages/Assistant').then(m => ({ default: m.AssistantChat })));
const AssistantSetup = lazy(() => import('../../pages/Assistant').then(m => ({ default: m.AssistantSetup })));
const AssistantHistory = lazy(() => import('../../pages/Assistant').then(m => ({ default: m.AssistantHistory })));

/** Where the panel covers the page instead of sitting beside it (CSS: .assistant-scrim). */
const COVERS = NARROW;

export function AssistantPanel({ available }: { available: boolean }) {
  const { t } = useTranslation('assistant');
  const { t: tc } = useTranslation();
  const session = useAssistantSession();
  const view = useViewContext();
  // The list of conversations takes the panel's place until one is picked; wider gives long answers room.
  const [history, setHistory] = useState(false);
  // Its width on a wide screen: dragged at its edge, or switched between normal and wide.
  const wider = session.width > (PANEL_WIDTH.normal + PANEL_WIDTH.wide) / 2;
  const panel = useRef<HTMLElement>(null);
  const shown = available && session.button;
  const open = shown && session.open;
  // Providers are asked for when the panel first opens, and again on each opening (one may have been set up since).
  const providers = useRead(
    () => (open ? getAiProviders() : Promise.resolve(null)),
    [open],
    () => peek<AiProviders>('assistant/providers', {}) ?? null,
  );
  const setup = providers.data;
  // Shift A opens or closes it (not while typing); Escape inside closes it and gives focus back to the button.
  const keyed = useRef(false);
  useEffect(() => {
    if (!shown) return;
    function onKey(e: KeyboardEvent) {
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if (!typing && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const opening = !assistantSession.get().open;
        // Opened from the keyboard, the keyboard goes with it, so Escape closes it again.
        keyed.current = opening;
        assistantSession.setOpen(opening);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown]);
  // Where there's room (the page keeps at least 760 px), it sits beside the page instead of over it
  // (CSS: body.assistant-docked, --assistant-width).
  useEffect(() => {
    document.documentElement.style.setProperty('--assistant-width', `${session.width}px`);
    const place = () =>
      document.body.classList.toggle('assistant-docked', open && window.innerWidth >= session.width + 760);
    place();
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      document.body.classList.remove('assistant-docked');
    };
  }, [open, session.width]);
  useEffect(() => {
    if (!open) setHistory(false);
  }, [open]);
  // Where it covers the page (a phone or a narrow window, behind a scrim), it is a real modal: the page behind can't
  // be reached by Tab, a screen reader or scrolling. Beside the page on a wide screen it stays a panel to work with.
  const [covers, setCovers] = useState(() => window.matchMedia(COVERS).matches);
  useEffect(() => {
    const query = window.matchMedia(COVERS);
    const change = () => setCovers(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    const sheet = panel.current;
    if (!open || !covers || !sheet?.parentElement) return;
    // Everything beside it but the scrim, which a tap closes it on.
    const behind = [...sheet.parentElement.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== sheet && !el.inert && !el.classList.contains('assistant-scrim'),
    );
    for (const el of behind) el.inert = true;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Focus starts inside unless something there already has it (the question box focuses itself).
    if (!sheet.contains(document.activeElement)) {
      [...sheet.querySelectorAll<HTMLElement>('textarea, input, button')]
        .find(el => el.getClientRects().length)
        ?.focus();
    }
    return () => {
      for (const el of behind) el.inert = false;
      document.body.style.overflow = overflow;
    };
  }, [open, covers]);
  useEffect(() => {
    if (!open || !keyed.current) return;
    keyed.current = false;
    // After the question box's own focus (it may focus itself as it mounts), and only if nothing inside has it yet.
    const timer = window.setTimeout(() => {
      const sheet = panel.current;
      if (!sheet || sheet.contains(document.activeElement)) return;
      [...sheet.querySelectorAll<HTMLElement>('textarea, input, button')]
        .find(el => el.getClientRects().length)
        ?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);
  // Covering the page it is a dialog to Back too, however it was opened (a button, a card, a link to it): Back closes
  // it before it changes the page (dialogsteps.ts).
  useEffect(() => {
    if (!open || !covers) return;
    return dialogStep(() => assistantSession.setOpen(false));
  }, [open, covers]);
  // Closing gives the focus back to what opened it (the sidebar's or top bar's button, a card's ✦), or the button.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) (assistantSession.opener() ?? shownOpener())?.focus();
    wasOpen.current = open;
  }, [open]);
  if (!shown) return null;
  const ready = setup?.providers.some(p => p.ready);
  const close = () => assistantSession.setOpen(false);
  return (
    <>
      {/* Phones: the page behind the sheet dims, and a tap there closes it. */}
      {open && <div className="assistant-scrim" aria-hidden="true" onClick={close} />}
      {open && (
        <aside
          ref={panel}
          className={`assistant-panel${wider ? ' wider' : ''}`}
          role="dialog"
          aria-modal={covers}
          aria-label={t('title')}
          onKeyDown={e => {
            // Escape while an answer is written stops it (the question box handles that); otherwise it closes.
            if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.dialog')) {
              e.preventDefault();
              close();
            }
          }}
        >
          {/* Its left edge drags to make it wider or narrower; arrow keys do the same. */}
          <div
            className="assistant-resize hide-sm"
            role="separator"
            aria-orientation="vertical"
            aria-label={t('panel.resize')}
            aria-valuemin={PANEL_WIDTH.min}
            aria-valuemax={PANEL_WIDTH.max}
            aria-valuenow={session.width}
            tabIndex={0}
            onKeyDown={e => {
              const step = (e.key === 'ArrowLeft' ? 40 : e.key === 'ArrowRight' ? -40 : 0) * (readsRtl() ? -1 : 1);
              if (!step) return;
              e.preventDefault();
              assistantSession.setWidth(assistantSession.get().width + step);
            }}
            onPointerDown={e => {
              e.preventDefault();
              const handle = e.currentTarget;
              handle.setPointerCapture(e.pointerId);
              // It moves by as much as the pointer does, from wherever the edge was grabbed.
              const startX = e.clientX;
              const startWidth = assistantSession.get().width;
              const move = (event: PointerEvent) =>
                assistantSession.setWidth(startWidth + (startX - event.clientX) * (readsRtl() ? -1 : 1));
              const stop = () => {
                handle.removeEventListener('pointermove', move);
                handle.removeEventListener('pointerup', stop);
                handle.removeEventListener('pointercancel', stop);
              };
              handle.addEventListener('pointermove', move);
              handle.addEventListener('pointerup', stop);
              handle.addEventListener('pointercancel', stop);
            }}
          />
          <header className="assistant-panel-head">
            <span className="assistant-avatar" aria-hidden="true">
              <Sparkles size={14} />
            </span>
            <h2>{history ? t('conversations') : t('title')}</h2>
            <span className="assistant-panel-actions">
              {ready && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('conversations')}
                    title={t('conversations')}
                    aria-pressed={history}
                    onClick={() => setHistory(h => !h)}
                  >
                    <History size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('newChat')}
                    title={t('newChat')}
                    onClick={() => {
                      assistantSession.setThread(null);
                      setHistory(false);
                    }}
                  >
                    <MessageSquarePlus size={16} />
                  </button>
                </>
              )}
              <button
                type="button"
                className="icon-btn hide-sm"
                aria-label={wider ? t('panel.narrower') : t('panel.wider')}
                title={wider ? t('panel.narrower') : t('panel.wider')}
                aria-pressed={wider}
                onClick={() => assistantSession.setWidth(wider ? PANEL_WIDTH.normal : PANEL_WIDTH.wide)}
              >
                {wider ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('panel.close')}
                title={t('panel.close')}
                onClick={close}
              >
                <X size={16} />
              </button>
            </span>
          </header>
          <div className="assistant-panel-body">
            <Suspense fallback={<LoadState label={t('title')} />}>
              {setup === null ? (
                <LoadState
                  label={t('title')}
                  error={providers.failed ? tc('errors.failed') : ''}
                  retry={providers.retry}
                />
              ) : !ready ? (
                <AssistantSetup />
              ) : history ? (
                <AssistantHistory onOpen={() => setHistory(false)} />
              ) : (
                <AssistantChat setup={setup} view={view} />
              )}
            </Suspense>
          </div>
        </aside>
      )}
    </>
  );
}

/** The button that opens the assistant where it's on screen now: the sidebar's, or the top bar's on phones. */
function shownOpener() {
  return [...document.querySelectorAll<HTMLElement>('.assistant-opener')].find(el => el.getClientRects().length);
}

/** The assistant opens from the shell, beside search: a button floating over the page would cover its figures.
 *  `place`: the phone's top bar, or the sidebar on wider screens. */
export function AssistantOpener({ available, place }: { available: boolean; place: 'top' | 'side' }) {
  const { t } = useTranslation('assistant');
  const session = useAssistantSession();
  if (!available || !session.button) return null;
  return (
    <button
      type="button"
      className={`icon-btn assistant-opener ${place === 'top' ? 'assistant-top' : 'assistant-side'}`}
      aria-label={t('panel.open')}
      title={t('panel.openHint')}
      aria-expanded={session.open}
      onClick={() => assistantSession.setOpen(!session.open)}
    >
      <Sparkles size={place === 'top' ? 18 : 17} />
    </button>
  );
}
