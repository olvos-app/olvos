// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One setting in a form's folded options: name and hint left, control right (stacked on a phone).
// The hint describes the control rather than being part of its name.
import { type ReactNode, useId } from 'react';

export function OptionRow({
  label,
  hint,
  children,
  labelled = true,
}: {
  label: string;
  hint?: string;
  /** The control, given the id its name points at and the id of its hint. */
  children: (ids: { id: string; describedBy?: string }) => ReactNode;
  /** False for a control that names itself (a select carries its own label). */
  labelled?: boolean;
}) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="field-option">
      <div className="field-option-text">
        {labelled ? (
          <label htmlFor={id} className="field-option-name">
            {label}
          </label>
        ) : (
          <span className="field-option-name">{label}</span>
        )}
        {hint && (
          <small id={hintId} className="field-option-hint">
            {hint}
          </small>
        )}
      </div>
      <div className="field-option-control">{children({ id, describedBy: hint ? hintId : undefined })}</div>
    </div>
  );
}
