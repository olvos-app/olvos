// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Room for what is still being read: its own layout, drawn unseen and unread, so nothing moves when the figures come.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** `children` are laid out from stand-in numbers and never shown; `label` says what is loading. */
export function Held({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="held" role="status" aria-busy="true" aria-label={t('shell.loadingNamed', { label })}>
      <div className="held-shape" aria-hidden="true" inert>
        {children}
      </div>
    </div>
  );
}

/** Words shown now, in the room the words replacing them (`later`) will take. */
export const HeldText = ({ children, later }: { children?: ReactNode; later: ReactNode }) => (
  <span className="held-text">
    <span>{children}</span>
    <span className="held-shape" aria-hidden="true">
      {later}
    </span>
  </span>
);
