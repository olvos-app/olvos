// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A number field that keeps what is typed while it is edited, so "12." or "1," isn't cut back to "12" or "1" before
// the next digit, and reads it in the region's format: money as typed money ("1,500" is 1500 where a comma groups),
// anything else as a plain decimal.
import { type InputHTMLAttributes, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { amountText, decimalText, editableText } from '../../lib/numbers.mjs';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  /** NaN shows as empty. */
  value: number;
  /** The number typed, NaN while the field is empty or not a number. */
  onValue: (value: number) => void;
  /** Money (the default) groups thousands as the region does; otherwise a lone mark is always the decimal. */
  money?: boolean;
  /** Shows 0 as empty, for a field that starts blank. */
  blankZero?: boolean;
};

export function NumberInput({ value, onValue, money = true, blankZero = false, onBlur, ...rest }: Props) {
  const { t } = useTranslation('common');
  const [text, setText] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const read = (typed: string) => (typed.trim() === '' ? NaN : Number((money ? amountText : decimalText)(typed)));
  // Text that isn't a number stays, marked, for the person to fix: never taken as empty or as the last number.
  const unreadable = text !== null && text.trim() !== '' && !Number.isFinite(read(text));
  // While digits and marks are still being typed ("1,234,5" on the way to 1,234,567) nothing is marked yet; a letter is.
  const marked = unreadable && (!typing || /[^\d\s.,'’+\-−–]/u.test(text ?? ''));
  useEffect(() => input.current?.setCustomValidity(unreadable ? t('notNumber') : ''), [unreadable, t]);
  // A number set from outside (a reset, another currency) replaces text left unreadable once the field isn't in use.
  const outside = useRef(value);
  useEffect(() => {
    if (Object.is(outside.current, value)) return;
    outside.current = value;
    if (unreadable && !typing && Number.isFinite(value)) setText(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new value from outside replaces the text
  }, [value]);
  // In the region's decimal mark, so an edit to it reads back as the same kind of number.
  const shown = Number.isFinite(value) && !(blankZero && value === 0) ? editableText(value) : '';
  return (
    <input
      ref={input}
      inputMode="decimal"
      {...rest}
      aria-invalid={marked || undefined}
      data-unreadable={unreadable || undefined}
      title={marked ? t('notNumber') : rest.title}
      value={text ?? shown}
      onChange={e => {
        // Typing starts with a keystroke, not with the focus a refused save moves here, which keeps its mark.
        setTyping(true);
        setText(e.target.value);
        onValue(read(e.target.value));
      }}
      onBlur={e => {
        setTyping(false);
        if (!unreadable) setText(null);
        onBlur?.(e);
      }}
    />
  );
}

/** The first number field under `root` holding text that isn't a number, focused and explained; null when none. */
export function unreadableField(root: Element | null | undefined) {
  const field = root?.querySelector<HTMLInputElement>('input[data-unreadable]') ?? null;
  field?.focus();
  field?.reportValidity();
  return field;
}
