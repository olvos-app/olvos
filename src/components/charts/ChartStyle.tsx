// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Shared representation control: one View menu (the chosen style's icon and name), so a chart's controls stay one row.
import '../../i18n/text/chart';

import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  AreaChart,
  ChartCandlestick,
  ChartColumn,
  ChartLine,
  ChartNoAxesColumn,
  ChartPie,
  Check,
  ChevronDown,
  Grid2X2,
  LayoutGrid,
  List,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { TapMenu, TapTrigger } from '../ui/TapMenu';

/** A step line, drawn like the other chart icons (lucide has none): flat runs joined by straight risers, on axes. */
function StepsIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <path d="M7 16h4v-5h4V7h4" />
    </svg>
  );
}
/** The icon of each representation; its name is in the chart language file (styles). */
const STYLES = {
  heatmap: Grid2X2,
  line: ChartLine,
  area: AreaChart,
  step: StepsIcon,
  bars: ChartColumn,
  candles: ChartCandlestick,
  donut: ChartPie,
  treemap: LayoutGrid,
  table: List,
  columns: ChartNoAxesColumn,
};
export function ChartStyle({
  label,
  value,
  options,
  onChange,
  children,
}: {
  label: string;
  value: string;
  options: (keyof typeof STYLES)[];
  onChange: (value: string) => void;
  /** More of the chart's choices (menu items), below the styles: a chart keeps one control. */
  children?: ReactNode;
}) {
  const { t } = useTranslation('chart');
  const current = (options as string[]).includes(value) ? (value as keyof typeof STYLES) : options[0];
  const Current = STYLES[current];
  const currentName = t(`styles.${current}`);
  return (
    <div className="chart-style" role="group" aria-label={t('representation', { label })}>
      <TapMenu modal={false}>
        <TapTrigger className="chart-view" aria-label={t('viewAs', { name: currentName })}>
          <Current size={14} aria-hidden="true" />
          <span>{currentName}</span>
          <ChevronDown size={14} aria-hidden="true" className="chart-view-chevron" />
        </TapTrigger>
        <Menu.Portal>
          <Menu.Content className="menu chart-view-menu" align="end" sideOffset={4} collisionPadding={8}>
            <Menu.RadioGroup value={current} onValueChange={onChange}>
              {options.map(key => {
                const Icon = STYLES[key];
                return (
                  <Menu.RadioItem className="menu-item" key={key} value={key}>
                    <Icon size={16} aria-hidden="true" />
                    <span className="grow">{t(`styles.${key}`)}</span>
                    <Menu.ItemIndicator className="chart-view-check">
                      <Check size={16} aria-hidden="true" />
                    </Menu.ItemIndicator>
                  </Menu.RadioItem>
                );
              })}
            </Menu.RadioGroup>
            {children && <Menu.Separator className="menu-sep" />}
            {children}
          </Menu.Content>
        </Menu.Portal>
      </TapMenu>
    </div>
  );
}
