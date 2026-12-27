// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A field the browser's own checks refuse (required, a minimum length, a range) says why under itself, in the app's
// words, instead of in the browser's bubble: a bubble covers the next field on a phone and speaks the browser's language.
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const MARK = 'data-field-error';

const described = (field: Field) => (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
const isOwn = (id: string) => document.getElementById(id)?.hasAttribute(MARK) === true;
const clear = (field: Field) => {
  const ids = described(field);
  const kept = ids.filter(id => !isOwn(id));
  for (const id of ids) if (!kept.includes(id)) document.getElementById(id)?.remove();
  if (kept.length) field.setAttribute('aria-describedby', kept.join(' '));
  else field.removeAttribute('aria-describedby');
  field.removeAttribute('aria-invalid');
};

/** After the app itself filled fields in (a receipt read), which sends no input event: the notes on valid ones go. */
export function clearFixedErrors() {
  for (const field of document.querySelectorAll<Field>('[aria-invalid][aria-describedby]')) {
    if (described(field).some(isOwn) && field.validity?.valid) clear(field);
  }
}

export function useFieldErrors() {
  const { t } = useTranslation('common');
  useEffect(() => {
    const reason = (field: Field) => {
      const v = field.validity;
      if (v.valueMissing) return t('validity.missing');
      if (v.tooShort && 'minLength' in field) return t('validity.tooShort', { count: field.minLength });
      if (v.rangeUnderflow && 'min' in field) return t('validity.under', { min: field.min });
      if (v.rangeOverflow && 'max' in field) return t('validity.over', { max: field.max });
      // A field with a pattern says what it takes in its title.
      if (v.patternMismatch && field.title) return field.title;
      return t('validity.other');
    };
    const isError = (id: string) => document.getElementById(id)?.matches('.form-error, [role="alert"]') === true;
    let first: Field | null = null;
    const invalid = (event: Event) => {
      const field = event.target as Field;
      event.preventDefault();
      // A field that says its own error (the form set one) keeps it; a hint beside it is read together with ours.
      if (described(field).some(id => isError(id) && !isOwn(id))) {
        if (!first) {
          first = field;
          field.focus();
          queueMicrotask(() => (first = null));
        }
        return;
      }
      clear(field);
      const note = document.createElement('small');
      note.className = 'form-error';
      note.setAttribute(MARK, '');
      note.id = `field-error-${Math.random().toString(36).slice(2, 9)}`;
      note.textContent = reason(field);
      (field.closest('label') ?? field.parentElement)?.append(note);
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', [...described(field), note.id].join(' '));
      // The first refused field of a submit takes focus, as the bubble's would.
      if (!first) {
        first = field;
        field.focus();
        queueMicrotask(() => (first = null));
      }
    };
    // Fixed as it is typed: the note goes.
    const typed = (event: Event) => {
      const field = event.target as Field;
      if (described(field).some(isOwn) && field.validity?.valid) clear(field);
    };
    document.addEventListener('invalid', invalid, true);
    document.addEventListener('input', typed, true);
    return () => {
      document.removeEventListener('invalid', invalid, true);
      document.removeEventListener('input', typed, true);
    };
  }, [t]);
}
