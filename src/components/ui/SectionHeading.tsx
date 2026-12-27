// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A card heading that hides visually when the page already shows the same name, staying for screen readers.
import { createContext, type ReactNode, useContext } from 'react';

/** The name the page already shows above its content; empty where there is none. */
export const NamedByPage = createContext('');

/** Whether a heading with this text only repeats what the page already says. */
export function useRepeatsPageName(title: ReactNode) {
  const named = useContext(NamedByPage);
  return typeof title === 'string' && named !== '' && title.trim() === named;
}

export function SectionHeading({ id, children }: { id?: string; children: ReactNode }) {
  const repeats = useRepeatsPageName(children);
  return (
    <h2 id={id} className={repeats ? 'sr-only' : undefined}>
      {children}
    </h2>
  );
}
