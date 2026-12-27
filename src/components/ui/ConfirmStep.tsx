// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A destructive action asked twice, in place: the first press says what will happen and offers the button that does it.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from './primitives/button';

export function ConfirmStep({
  trigger,
  note,
  action,
  onConfirm,
  busy = false,
}: {
  /** The first button; `ask` shows the confirmation in its place. */
  trigger: (ask: () => void) => ReactNode;
  /** What pressing the action will do and what is lost, in a few words. */
  note: string;
  /** The action's own button text ("Revoke Laptop"). */
  action: string;
  /** Shows its own error: a rejection closes the confirmation and goes no further. */
  onConfirm: () => unknown;
  busy?: boolean;
}) {
  const { t } = useTranslation('common');
  const [asking, setAsking] = useState(false);
  const step = useRef<HTMLSpanElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const place = useRef<{ parent: Element; index: number } | null>(null);
  // The confirmation takes the focus, so a keyboard user hears what it will do; stepping back returns it to the first
  // button, found by its place because it is a new element.
  useEffect(() => {
    if (asking) return confirm.current?.focus();
    const back = place.current && place.current.parent.children[place.current.index];
    place.current = null;
    (back?.matches('button') ? (back as HTMLElement) : back?.querySelector('button'))?.focus();
  }, [asking]);
  const close = () => {
    const parent = step.current?.parentElement;
    place.current = parent ? { parent, index: [...parent.children].indexOf(step.current!) } : null;
    setAsking(false);
  };
  if (!asking) return <>{trigger(() => setAsking(true))}</>;
  return (
    <span ref={step} className="confirm-step" role="group" aria-label={note}>
      <small>{note}</small>
      <Button
        ref={confirm}
        type="button"
        variant="danger"
        size="sm"
        disabled={busy}
        onClick={async () => {
          try {
            await onConfirm();
          } finally {
            close();
          }
        }}
      >
        {action}
      </Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={close}>
        {t('confirmStep.cancel')}
      </Button>
    </span>
  );
}
