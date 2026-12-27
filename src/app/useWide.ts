// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Wide screens show the sidebar (or the floating bar) and the desktop layouts; narrow ones the phone layouts.
// Desktop (the sidebar is shown) has no top bar: its controls live in the sidebar foot and the period above the page.
import { useSyncExternalStore } from 'react';

import { PHONE, PHONE_BAR, WIDE } from '../lib/breakpoints';

function useMedia(query: string) {
  return useSyncExternalStore(
    change => {
      const media = window.matchMedia(query);
      media.addEventListener('change', change);
      return () => media.removeEventListener('change', change);
    },
    () => window.matchMedia(query).matches,
  );
}

export const useWide = () => useMedia(WIDE);

/** A phone's width (tablets keep the wider layouts). */
export const usePhone = () => useMedia(PHONE);

/** A phone upright or held sideways (short, on touch): layouts that put a page's main thing first. */
export const useHandheld = () => useMedia(PHONE_BAR);
