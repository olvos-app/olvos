// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The indicators switched on, and the periods each is worked out over: kept for the person, drawn on the chart.
import { useEffect, useState } from 'react';

import { keptPeriods, keptStudies } from '../../../app/keptStudies';
import { BELOW, canStudy, ON_PRICE, periodsOf, type Study } from '../../../lib/chartStudies.mjs';
import { MAIN } from './library';
import type { Plot } from './plot';

export type Studies = ReturnType<typeof useStudies>;
export const onPrice = (study: Study) => (ON_PRICE as readonly string[]).includes(study);

export function useStudies({ chart: chartRef, ready }: Plot, history: { everyBar: boolean; hasVolume: boolean }) {
  const [chosen, setChosen] = useState<Study[]>(keptStudies.read);
  useEffect(() => keptStudies.write(chosen), [chosen]);
  const [periods, setPeriods] = useState(keptPeriods.read);
  useEffect(() => keptPeriods.write(periods), [periods]);
  // What is being typed for an indicator's periods, until it reads as a list the indicator can take.
  const [typing, setTyping] = useState<Partial<Record<Study, string>>>({});
  // An indicator is only offered where the history can work it out.
  const usable = (study: Study) => canStudy(study, history);

  // Over the price in one stack, each of the others in a pane of its own.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ready) return;
    const now = new Set(chart.getIndicators().map(indicator => indicator.name));
    for (const study of [...ON_PRICE, ...BELOW]) {
      const wanted = chosen.includes(study) && usable(study);
      if (wanted && !now.has(study)) {
        const own = periods[study] ? { calcParams: periods[study] } : {};
        if (onPrice(study)) {
          chart.createIndicator({ name: study, paneId: MAIN, ...own }, true);
        } else {
          chart.createIndicator({ name: study, paneId: `pane-${study}`, ...own });
          chart.setPaneOptions({ id: `pane-${study}`, height: study === 'VOL' ? 72 : 96, minHeight: 48 });
        }
      } else if (!wanted && now.has(study)) {
        chart.removeIndicator({ name: study });
      }
    }
    chart.resize();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a later change of a period is applied where it is typed
  }, [ready, chosen]);

  return {
    chosen,
    /** Those switched on that this history can draw. */
    drawn: chosen.filter(usable),
    periods,
    typing,
    usable,
    toggle: (study: Study) => setChosen(now => (now.includes(study) ? now.filter(s => s !== study) : [...now, study])),
    /** Periods as they are typed: drawn and kept once they read as a list the indicator can take. */
    type(study: Study, text: string) {
      const values = periodsOf(study, text);
      setTyping(now => ({ ...now, [study]: text }));
      if (!values) return;
      setPeriods(now => ({ ...now, [study]: values }));
      chartRef.current?.overrideIndicator({ name: study, calcParams: values });
    },
    typed: (study: Study) => setTyping(({ [study]: _done, ...rest }) => rest),
  };
}
