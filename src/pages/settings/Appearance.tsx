// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Appearance: theme, presets, accent, text and density.
import '../../i18n/text/settings';

import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ACCENTS, type Detail, PRESETS, type Theme, usePreferences } from '../../app/preferences';
import { useWide } from '../../app/useWide';
import { radioGroup } from '../../components/ui/radios';
import { SectionHeading } from '../../components/ui/SectionHeading';
import { Segmented, Switch } from '../../components/ui/ui';
import { APP } from '../../lib/server';
import { useTextSize } from '../../lib/textsize';
import { ChoicesUnread } from './ChoicesUnread';
import { Row } from './Row';

/** Theme presets as small previews: page, card, text and the primary button, in each preset's own tones. */
function PresetPicker() {
  const { preset, setPreset } = usePreferences();
  const { t } = useTranslation('settings');
  const keys = radioGroup(PRESETS, preset, setPreset);
  return (
    <Row title={t('preset.title')} hint={t('preset.hint')}>
      <div className="preset-picker" role="radiogroup" aria-label={t('preset.label')} onKeyDown={keys.onKeyDown}>
        {PRESETS.map(id => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={preset === id}
            tabIndex={keys.tabIndex(id)}
            className="preset-option"
            data-preset-preview={id}
            onClick={() => setPreset(id)}
          >
            <span className="preset-preview" aria-hidden>
              <span className="preset-card">
                <i />
                <i />
                <b />
              </span>
            </span>
            <span>{t(`preset.names.${id}`)}</span>
          </button>
        ))}
      </div>
    </Row>
  );
}

export function Appearance() {
  const { t } = useTranslation('settings');
  const p = usePreferences();
  // The phone's own text size wins when it is the larger (src/lib/textsize.ts).
  const shown = useTextSize().step;
  const accents = radioGroup(ACCENTS, p.accent, p.setAccent);
  // The sidebar is there only on a wide screen; a phone or tablet shell has none to collapse.
  const wide = useWide();
  return (
    <section className="card settings-card">
      <SectionHeading>{t('appearance.title')}</SectionHeading>
      <ChoicesUnread />
      <Row title={t('appearance.detail')} hint={t('appearance.detailHint')}>
        <Segmented<Detail>
          label={t('appearance.detail')}
          value={p.detail}
          onChange={p.setDetail}
          options={[
            { value: 'simple', label: t('appearance.simple') },
            { value: 'advanced', label: t('appearance.advanced') },
          ]}
        />
      </Row>
      <Row title={t('appearance.theme')}>
        <Segmented<Theme>
          label={t('appearance.theme')}
          value={p.theme}
          onChange={p.setTheme}
          options={[
            {
              value: 'light',
              label: (
                <>
                  <Sun size={14} /> {t('appearance.light')}
                </>
              ),
            },
            {
              value: 'dark',
              label: (
                <>
                  <Moon size={14} /> {t('appearance.dark')}
                </>
              ),
            },
            {
              value: 'system',
              label: (
                <>
                  <Monitor size={14} /> {t('appearance.system')}
                </>
              ),
            },
          ]}
        />
      </Row>
      <PresetPicker />
      <Row title={t('appearance.accent')} hint={t('appearance.accentHint')}>
        <div className="swatches" role="radiogroup" aria-label={t('appearance.accent')} onKeyDown={accents.onKeyDown}>
          {ACCENTS.map(a => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={p.accent === a}
              tabIndex={accents.tabIndex(a)}
              aria-label={t(`appearance.accents.${a}`)}
              title={t(`appearance.accents.${a}`)}
              className={`swatch swatch-${a}`}
              onClick={() => p.setAccent(a)}
            >
              {p.accent === a && <Check size={14} />}
            </button>
          ))}
        </div>
      </Row>
      <Row title={t('appearance.gains')} hint={t('appearance.gainsHint')}>
        <Segmented
          label={t('appearance.gains')}
          value={p.gains}
          onChange={p.setGains}
          options={[
            { value: 'green-up', label: t('appearance.gainsGreen') },
            { value: 'red-up', label: t('appearance.gainsRed') },
          ]}
        />
      </Row>
      <Row title={t('appearance.density')}>
        <Segmented
          label={t('appearance.density')}
          value={p.density}
          onChange={p.setDensity}
          options={[
            { value: 'comfortable', label: t('appearance.comfortable') },
            { value: 'compact', label: t('appearance.compact') },
          ]}
        />
      </Row>
      <Row
        title={t('appearance.textSize')}
        // A browser leaves the phone's own text size to its zoom, which grows the whole page; the phone app follows it.
        hint={shown !== p.textSize ? t('appearance.textSizePhone') : APP ? undefined : t('appearance.textSizeBrowser')}
      >
        <Segmented
          label={t('appearance.textSize')}
          value={p.textSize}
          onChange={p.setTextSize}
          options={[
            { value: 'small', label: t('appearance.small') },
            { value: 'default', label: t('appearance.default') },
            { value: 'large', label: t('appearance.large') },
            { value: 'xlarge', label: t('textSize.xlarge') },
          ]}
        />
      </Row>
      <Row title={t('appearance.font')} hint={t('appearance.fontHint')}>
        <Segmented
          label={t('appearance.font')}
          value={p.font}
          onChange={p.setFont}
          options={[
            { value: 'manrope', label: t('appearance.fontOlvos') },
            { value: 'system', label: t('appearance.fontSystem') },
          ]}
        />
      </Row>
      {wide && (
        <Row title={t('appearance.sidebar')}>
          <Switch label={t('appearance.sidebar')} checked={p.sidebarCollapsed} onChange={p.setSidebarCollapsed} />
        </Row>
      )}
    </section>
  );
}
