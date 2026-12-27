// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tools: quick helpers, each at its own address (#/tools/<tool>). Add a tool to TOOLS to list it.
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';

import { useRoute } from '../app/router';
import { CurrencyConverter, ExchangeRates } from '../components/markets/ExchangeRates';
import { NotFound } from '../components/ui/NotFound';
import { Segmented } from '../components/ui/ui';

const TOOLS = [
  { id: 'convert', Tool: CurrencyConverter },
  { id: 'rates', Tool: ExchangeRates },
] as const satisfies readonly { id: string; Tool: ComponentType }[];
type ToolId = (typeof TOOLS)[number]['id'];

export function Tools() {
  const { t } = useTranslation('common');
  const { sub, navigate } = useRoute();
  const chosen = TOOLS.find(tool => tool.id === sub) ?? TOOLS[0];
  const label = (id: ToolId) => t(`tools.items.${id}.name`);
  if (sub && !TOOLS.some(tool => tool.id === sub)) {
    return <NotFound to={t('pages.tools')} onGo={() => navigate('tools')} />;
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('pages.tools')}</h1>
          <p>{t('tools.intro')}</p>
        </div>
      </div>
      <div className="tools-workspace">
        <Segmented<ToolId>
          label={t('tools.label')}
          value={chosen.id}
          options={TOOLS.map(({ id }) => ({ value: id, label: label(id) }))}
          onChange={id => navigate('tools', id === TOOLS[0].id ? '' : id, {}, { keepScroll: true })}
        />
        <div className="tool-body">
          <chosen.Tool />
        </div>
      </div>
    </>
  );
}
