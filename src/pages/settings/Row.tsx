// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The row every setting sits in: its name and hint on one side, its control on the other.
import { type ReactNode } from 'react';

export function Row({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `setting-row ${className}` : 'setting-row'}>
      <div>
        <strong>{title}</strong>
        {hint && <p>{hint}</p>}
      </div>
      {children && <div className="setting-control">{children}</div>}
    </div>
  );
}
