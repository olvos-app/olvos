// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The Overview's widget registry. `npm run new-widget` adds one (docs/extending.md): it exports a `definition` from
// `<Name>.tsx`, is listed below and named under `widgets.<id>` in src/i18n/en/overview.json (the id's type comes from there).
import type { ComponentType } from 'react';

import type overviewText from '../../../i18n/en/overview.json';
import { definition as accounts } from './Accounts';
import { definition as allocation } from './Allocation';
import { definition as budgets } from './Budgets';
import { definition as cashflow } from './CashFlow';
import { definition as change } from './Change';
import { definition as crypto } from './Crypto';
import { definition as debts } from './Debts';
import { definition as fire } from './Fire';
import { definition as goals } from './Goals';
import { definition as holdings } from './Holdings';
import { definition as keys } from './KeyNumbers';
import { definition as milestones } from './Milestones';
import { definition as moneyFlow } from './MoneyFlow';
import { definition as monthly } from './Monthly';
import { definition as outlook } from './Outlook';
import { definition as payments } from './Payments';
import { definition as performers } from './Performers';
import { definition as plan } from './Plan';
import { definition as risk } from './Risk';
import { definition as runway } from './Runway';
import type { WidgetOption, WidgetProps } from './shared';
import { definition as sources } from './Sources';
import { definition as sourcesDistribution } from './SourcesDistribution';
import { definition as spending } from './Spending';
import { definition as upcoming } from './Upcoming';

export { WidgetIcon, type WidgetOption, type WidgetProps } from './shared';

/** A widget's id, which is also the key of its name in the language files (overview.json, widgets). */
export type WidgetId = keyof (typeof overviewText)['widgets'];

export type WidgetDefinition = {
  icon: ComponentType<{ size?: number }>;
  id: WidgetId;
  component: ComponentType<WidgetProps>;
  /** Width and height on the 12-column grid, before it measures the card. */
  w: number;
  h: number;
  options?: WidgetOption[];
  /** The optional page the widget belongs to: switched off with it. */
  page?: string;
};

/** In the order the widget picker lists them. */
export const WIDGETS: WidgetDefinition[] = [
  keys,
  change,
  allocation,
  holdings,
  performers,
  cashflow,
  moneyFlow,
  spending,
  payments,
  accounts,
  monthly,
  sources,
  debts,
  crypto,
  budgets,
  goals,
  upcoming,
  runway,
  fire,
  plan,
  risk,
  milestones,
  outlook,
  sourcesDistribution,
];
