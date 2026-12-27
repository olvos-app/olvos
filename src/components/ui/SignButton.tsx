// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Turns the amount in the field beside it into a minus and back: a phone's number keypad has no minus key.
import { Diff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const MINUS = /^\s*[-−–]\s*/;

/** Beside the field it belongs to, in the same element: an empty field gets the focus, ready for the number. */
export function SignButton({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('common');
  const minus = MINUS.test(value);
  return (
    <button
      type="button"
      className="sign-button"
      aria-label={t('minus')}
      title={t('minus')}
      aria-pressed={minus}
      onClick={event => {
        const digits = value.replace(MINUS, '');
        onChange(minus ? digits : `-${digits.replace(/^\s*\+/, '')}`);
        if (!digits) event.currentTarget.parentElement?.querySelector('input')?.focus();
      }}
    >
      <Diff size={16} aria-hidden="true" />
    </button>
  );
}
