// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The chart as its parts reach it: the library's own object, the element it is in, and which chart is ready.
import type { Chart } from 'klinecharts';
import { type RefObject, useEffect } from 'react';

import { fit } from './library';

export type Plot = {
  chart: RefObject<Chart | null>;
  holder: RefObject<HTMLDivElement | null>;
  /**
   * 0 while no chart is ready, a new number for each one made. A rebuilt chart is then new to the effects that draw on
   * it, even when the last one's end and its making fall in one render (as they can in Safari).
   */
  ready: number;
};

/** The whole history across the frame each time the frame changes; a person's own zoom stays in between. */
export function useRefit({ chart, holder, ready }: Plot, count: number, full: boolean, height: number) {
  useEffect(() => {
    if (!chart.current || !holder.current) return;
    chart.current.resize();
    fit(chart.current, holder.current, count);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new frame size refits: a person's own zoom is theirs to keep
  }, [full, height]);
  // A new width (a phone turned sideways, a window resized) refits the history across it, as a new frame does.
  useEffect(() => {
    const element = holder.current;
    if (!ready || !element) return;
    let width = element.clientWidth;
    const watch = new ResizeObserver(() => {
      if (Math.abs(element.clientWidth - width) < 2) return;
      width = element.clientWidth;
      if (!chart.current) return;
      chart.current.resize();
      fit(chart.current, element, count);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [chart, holder, ready, count]);
}
