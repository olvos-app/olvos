// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The chart's two menus: a phone's Chart tools and the wide row's Indicators.
import { useEffect, useState } from 'react';

import { PHONE_BAR } from '../../../lib/breakpoints';

export type Menus = ReturnType<typeof useMenus>;

export function useMenus() {
  const [kit, setKit] = useState(false);
  const [indicators, setIndicators] = useState(false);
  const close = () => {
    setKit(false);
    setIndicators(false);
  };
  // Across the phone's width a menu's button hides: its menu closes with it.
  useEffect(() => {
    const phone = window.matchMedia(PHONE_BAR);
    const crossed = () => {
      setKit(false);
      setIndicators(false);
    };
    phone.addEventListener('change', crossed);
    return () => phone.removeEventListener('change', crossed);
  }, []);
  return { kit, setKit, indicators, setIndicators, close };
}
