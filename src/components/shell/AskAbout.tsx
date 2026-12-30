// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// "Ask about this" on a card or selected text, answered by the assistant panel; only on money pages.
import '../../i18n/text/assistant';

import { Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import { getAiProviders } from '../../lib/api';
import { assistantSession, useAssistantSession } from '../../lib/assistantSession';

const MONEY_PAGES = new Set(['overview', 'investments', 'markets', 'cash-flow', 'assets', 'planning']);

/** Whether a provider can answer: with none, everything that asks would lead to the same setup screen. */
const useCanAsk = () =>
  useRead(
    () => getAiProviders(),
    [],
    () => null,
  ).data?.providers.some(p => p.ready) ?? false;

export function AskAbout({ title }: { title: string }) {
  const { t } = useTranslation('assistant');
  const { page } = useRoute();
  const session = useAssistantSession();
  const canAsk = useCanAsk();
  if (!MONEY_PAGES.has(page) || !session.button || !canAsk) return null;
  return (
    <button
      type="button"
      className="icon-btn card-ask"
      aria-label={t('askAbout.label', { title })}
      title={t('askAbout.label', { title })}
      onClick={() => {
        assistantSession.ask(t('askAbout.question', { title }), title);
        assistantSession.setOpen(true);
      }}
    >
      <Sparkles size={13} aria-hidden />
    </button>
  );
}

const MAX_SELECTION = 280;
type Picked = { text: string; x: number; y: number };

/**
 * "Ask about this" above selected text. Privacy: only the selected words are sent, and only on a press. Not in
 * fields, nor in the panel itself.
 */
export function SelectionAsk() {
  const { t } = useTranslation('assistant');
  const { page } = useRoute();
  const session = useAssistantSession();
  const [picked, setPicked] = useState<Picked | null>(null);
  const canAsk = useCanAsk();
  const on = MONEY_PAGES.has(page) && session.button && canAsk;
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const read = () => {
      const selection = window.getSelection();
      const text = selection?.toString().replace(/\s+/g, ' ').trim() ?? '';
      if (!selection || selection.rangeCount === 0 || text.length < 2 || text.length > MAX_SELECTION) {
        return setPicked(null);
      }
      const range = selection.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const element = node instanceof Element ? node : node.parentElement;
      if (
        !element?.closest('#main-content') ||
        element.closest('input, textarea, [contenteditable="true"], .assistant-panel')
      ) {
        return setPicked(null);
      }
      const box = range.getBoundingClientRect();
      if (!box.width && !box.height) return setPicked(null);
      setPicked({
        text,
        x: Math.min(Math.max(box.left + box.width / 2, 80), window.innerWidth - 80),
        y: Math.max(box.top - 8, 48),
      });
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 200);
    };
    const hide = () => setPicked(null);
    document.addEventListener('selectionchange', later);
    window.addEventListener('scroll', hide, { passive: true });
    later(); // text selected before the provider was read
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', later);
      window.removeEventListener('scroll', hide);
    };
  }, [on]);
  if (!on || !picked) return null;
  return (
    <button
      type="button"
      className="selection-ask"
      style={{ left: picked.x, top: picked.y }}
      // Keep the selection while pressing.
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        assistantSession.ask(t('askSelection.question', { text: picked.text }));
        assistantSession.setOpen(true);
        window.getSelection()?.removeAllRanges();
        setPicked(null);
      }}
    >
      <Sparkles size={13} aria-hidden />
      {t('askSelection.label')}
    </button>
  );
}
