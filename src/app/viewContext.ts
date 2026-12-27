// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the person is looking at, in words, for the assistant: the page and any account, holding, listing or tool
// open on it, the period its figures are for and a search typed there. Names and the person's own search words, never
// figures from the page (the assistant reads those through its tools).
import '../i18n/text/planning';

import { useTranslation } from 'react-i18next';

import { PAGES, pageSpec } from '../../shared/app/pages.mjs';
import { formatPeriod } from '../../shared/core/period.mjs';
import { holdingAt } from '../../shared/investments/instruments.mjs';
import { combinedHoldings } from '../lib/investments';
import { useSharedFilter } from '../lib/viewFilter';
import { useData } from './data';
import { useRoute } from './router';
import { useModel } from './useModel';

export type ViewKind = 'overview' | 'investments' | 'markets' | 'cashflow' | 'assets' | 'planning';
export type ViewContext = { kind: ViewKind; label: string; name: string | null };

const KINDS = Object.fromEntries(
  PAGES.flatMap(page => ('view' in page ? [[page.slug, page.view as ViewKind]] : [])),
) as Record<string, ViewKind>;

const PLANNING_TOOLS = ['month', 'growth', 'retirement', 'goal', 'loan', 'choices', 'decisions'];

/** The view as words, or null on pages about Olvos itself (Settings, Sources, Tools) rather than your money. */
export function useViewContext(): ViewContext | null {
  const { t } = useTranslation('common');
  const { t: tp } = useTranslation('planning');
  const { page, sub, params } = useRoute();
  const model = useModel();
  const { period, workspace } = useData();
  const search = useSharedFilter();
  const kind = KINDS[page];
  if (!kind) return null;
  const pageName = t(`pages.${page}` as 'pages.overview');
  let name: string | null = null;
  if (kind === 'investments' && sub === 'holding') {
    const holding = holdingAt(combinedHoldings(model.investments, model.insightsFor, model.value), params.key ?? '');
    if (holding) {
      name = holding.symbol && holding.symbol !== holding.name ? `${holding.name} (${holding.symbol})` : holding.name;
    }
  } else if (kind === 'markets' && sub) {
    name = sub.toUpperCase();
  }
  // Planning names its open tool (Retirement, Debt…), so a question about "this plan" knows which one.
  else if (kind === 'planning' && PLANNING_TOOLS.includes(sub)) {
    name = tp(`tools.${sub}` as 'tools.month');
  } else if (sub) {
    name = model.allAccounts.find(a => a.id === sub)?.name ?? null;
  }
  // A page whose figures follow the reporting period says which one is on screen, so "this month" means that one.
  const when =
    pageSpec(page)?.periodic && (workspace?.accounts.length ?? 0) > 0
      ? formatPeriod(period, t('period.modes.all'))
      : null;
  // A search narrows what's listed, so "these" means what it shows.
  const searched = search ? t('viewSearch', { text: search }) : null;
  return { kind, name, label: [pageName, name, when, searched].filter(Boolean).join(', ') };
}
