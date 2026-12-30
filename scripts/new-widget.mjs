#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Scaffold an Overview widget: npm run new-widget -- <id> "<Name>"
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { camel, ID, insertImport, nameFree } from './lib/scaffold.mjs';

/** "net-fees" → "NetFees", the widget's file. */
export const fileOf = id => camel(id)[0].toUpperCase() + camel(id).slice(1);

/** A starter widget showing accounts; replace its rows with the new widget's data. */
export const widget = id => `// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What this widget answers, in one line.
import '../../../i18n/text/overview';

import { LayoutGrid } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useModel } from '../../../app/useModel';
import { accountValue } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, ROWS, rowsOption, type WidgetProps } from './shared';

function ${fileOf(id)}Widget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const model = useModel();
  const { format } = usePreferences();
  // Replace from here: useModel() has the accounts and figures; useRead() reads anything else.
  const rows = model.workspace.accounts.slice(0, rowsOption(options));
  return (
    <>
      <Head title={t('widgets.${id}')} />
      <div className="list">
        {rows.map(account => {
          const value = accountValue(account, model.value);
          return (
            <div className="list-row" key={account.id}>
              <span className="grow">
                <strong>{account.name}</strong>
              </span>
              {/* What isn't known is said, never shown as zero. */}
              <strong>{value === null ? '—' : format(value)}</strong>
            </div>
          );
        })}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: '${id}',
  icon: LayoutGrid,
  component: ${fileOf(id)}Widget,
  w: 6,
  h: 10,
  options: [ROWS],
};
`;

/** The registry with one more widget: its import among the sorted ones, and its place at the end of the picker. */
export const register = (source, id) =>
  insertImport(source, `import { definition as ${camel(id)} } from './${fileOf(id)}';`).replace(
    /(export const WIDGETS: WidgetDefinition\[\] = \[[^\]]*?),?\n\];/,
    `$1,\n  ${camel(id)},\n];`,
  );

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [id = '', name = ''] = process.argv.slice(2);
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const text = join(root, 'src/i18n/en/overview.json');
  const catalogue = JSON.parse(readFileSync(text, 'utf8'));
  const file = join(root, 'src/pages/overview/widgets', `${fileOf(id || 'x')}.tsx`);
  if (!ID.test(id) || !name.trim()) {
    console.error(
      'Usage: npm run new-widget -- <id> "<Name>"\nThe id uses lowercase letters, digits and dashes, e.g. "net-fees".',
    );
    process.exit(1);
  }
  const taken = () => {
    console.error(`There is already a widget called "${id}".`);
    process.exit(1);
  };
  if (catalogue.widgets[id]) taken();
  const index = join(root, 'src/pages/overview/widgets/index.ts');
  if (!nameFree(readFileSync(index, 'utf8'), camel(id))) {
    console.error(`"${id}" can't be used as a name in code. Choose another id.`);
    process.exit(1);
  }
  try {
    writeFileSync(file, widget(id), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    taken();
  }
  writeFileSync(index, register(readFileSync(index, 'utf8'), id));
  catalogue.widgets[id] = name.trim();
  writeFileSync(text, `${JSON.stringify(catalogue, null, 2)}\n`);

  console.log(`Created:
  src/pages/overview/widgets/${fileOf(id)}.tsx   ← what it shows
  listed in src/pages/overview/widgets/index.ts, named in src/i18n/en/overview.json

Next:
  npm run dev            Overview → Customise (Advanced view), then press its name
  npm run check          before the pull request
To show it by default, add it to a preset in src/pages/overview/layout.mjs.`);
}
