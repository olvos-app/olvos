// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How wide each column of a bar chart is (MonthBars): under 24px the chart is one target instead of one per column.
import type { Locator } from '@playwright/test';

export const barWidth = (bars: Locator) =>
  bars.evaluate(box => {
    const columns = [...box.children].filter(child => child.classList.contains('month-bar'));
    const gap = Number.parseFloat(getComputedStyle(box).columnGap) || 0;
    return (box.getBoundingClientRect().width - gap * (columns.length - 1)) / columns.length;
  });
