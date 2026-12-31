// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Display: language, region, numbers, currency and what the navigation shows.
import '../../i18n/text/accounts';
import '../../i18n/text/settings';

import type { TFunction } from 'i18next';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { groupPages, moveInGroup, sidebarOrder } from '../../../shared/app/pages.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { useData } from '../../app/data';
import { HouseholdViewSwitch, useHouseholdPeople } from '../../app/household';
import { type PriceHistory, usePreferences } from '../../app/preferences';
import { CurrencySelect } from '../../components/ui/CurrencySelect';
import { SelectField } from '../../components/ui/SelectField';
import { Switch } from '../../components/ui/ui';
import type common from '../../i18n/en/common.json';
import { LANGUAGES } from '../../i18n/languages';
import { sentencesText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { regionFormats } from '../../lib/regions';
import { ChoicesUnread } from './ChoicesUnread';
import { Row } from './Row';
type PageName = keyof (typeof common)['pages'];

function historyNote(t: TFunction<'settings'>, history: PriceHistory | null) {
  if (!history?.total) return '';
  const saved = history.through
    ? t('display.historyThrough', { ready: history.ready, total: history.total, date: shortDate(history.through) })
    : t('display.historySaved', { ready: history.ready, total: history.total });
  return history.failing ? `${saved} ${t('display.historyFailing')}` : saved;
}

/** The languages to choose from: the offered ones, and the one in preview, named in itself ("Deutsch"). */
function languageOptions(language: string): typeof LANGUAGES {
  if (LANGUAGES.some(l => l.code === language)) return LANGUAGES;
  let name = language;
  try {
    name = new Intl.DisplayNames([language], { type: 'language' }).of(language) ?? language;
  } catch {
    // An unknown code is shown as itself.
  }
  return [...LANGUAGES, { code: language, name }];
}
/** Whether Display shows the language choice, so its description names only what is there. */
export const languageShown = (language: string) => languageOptions(language).length > 1;

/**
 * The interface language, offered once there is a choice: two complete languages, or a language being previewed (so
 * there is always a way back to English).
 */
function LanguageChoice() {
  const { language, setLanguage } = usePreferences();
  const { t } = useTranslation('settings');
  const options = languageOptions(language);
  if (options.length < 2) return null;
  return (
    <Row title={t('language.title')} hint={t('language.hint')}>
      <SelectField
        label={t('language.label')}
        value={language}
        onChange={setLanguage}
        options={options.map(l => ({ value: l.code, label: l.beta ? t('language.beta', { name: l.name }) : l.name }))}
      />
    </Row>
  );
}

/** Numbers and dates in a region's format, shown with a sample of each. */
function RegionFormat() {
  const { locale, setLocale } = usePreferences();
  const { t } = useTranslation('settings');
  const sample = `${(1234567.89).toLocaleString(appLocale(), { minimumFractionDigits: 2 })}, ${new Date().toLocaleDateString(appLocale(), { day: 'numeric', month: 'long', year: 'numeric' })}`;
  return (
    <Row title={t('region.title')} hint={t('region.hint', { sample })}>
      <SelectField
        label={t('region.label')}
        value={locale || 'browser'}
        onChange={value => setLocale(value === 'browser' ? '' : value)}
        options={[{ value: 'browser', label: t('region.browser') }, ...regionFormats(locale)]}
      />
    </Row>
  );
}

export function Display() {
  const { t } = useTranslation('settings');
  const { t: common } = useTranslation('common');
  const p = usePreferences();
  const { reload } = useData(); // account values change when market prices are turned on or off
  const [error, setError] = useState('');
  /** A switch kept on the server: refused, it stays as it was and says why. */
  const turn = (saving: Promise<unknown>) =>
    saving.then(
      () => setError(''),
      (e: Error) => setError(e.message),
    );
  const pages = ['overview', ...sidebarOrder(p.pageOrder).filter(x => !p.hiddenPages.includes(x)), 'sources'];
  const pageName = (page: string) => common(`pages.${page as PageName}`);
  return (
    <>
      <section className="card settings-card">
        <h2>{t('display.numbers')}</h2>
        <ChoicesUnread />
        <Row title={t('display.currency')} hint={t('display.currencyHint')}>
          <CurrencySelect />
        </Row>
        <HouseholdViewSetting />
        <LanguageChoice />
        <RegionFormat />
        <Row title={t('display.hide')} hint={t('display.hideHint')}>
          <Switch label={t('display.hide')} checked={p.hidden} onChange={p.setHidden} />
        </Row>
        <Row title={t('display.whole')} hint={t('display.wholeHint')}>
          <Switch label={t('display.whole')} checked={p.whole} onChange={p.setWhole} />
        </Row>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <Row title={t('display.logos')} hint={p.logosForcedOff ? t('display.logosOff') : t('display.logosHint')}>
          <Switch label={t('display.logos')} checked={p.logos} onChange={v => void turn(p.setLogos(v))} />
        </Row>
        <Row
          title={t('display.prices')}
          hint={
            p.pricesForcedOff
              ? t('display.pricesOff')
              : sentencesText([t('display.pricesHint'), historyNote(t, p.priceHistory)])
          }
        >
          <Switch
            label={t('display.prices')}
            checked={p.prices}
            onChange={v => void turn(p.setPrices(v).then(reload))}
          />
        </Row>
      </section>
      <section className="card settings-card">
        <h2>{t('display.navigation')}</h2>
        <Row title={t('display.start')}>
          <SelectField
            label={t('display.start')}
            value={pages.includes(p.startPage) ? p.startPage : 'overview'}
            onChange={p.setStartPage}
            options={pages.map(x => ({ value: x, label: common(`pages.${x as PageName}`) }))}
          />
        </Row>
        <Row title={t('display.pages')} hint={t('display.pagesHint')} />
        {/* The pages in their sidebar groups; each moves within its own group. */}
        {groupPages(p.pageOrder).map(group => {
          const groupName = common(`shell.groups.${group.id as 'money' | 'explore'}`);
          return (
            <div key={group.id} className="page-group">
              <h3 className="page-list-group">{groupName}</h3>
              <ul className="section-list page-list" aria-label={groupName}>
                {group.pages.map((page, i) => (
                  <li key={page}>
                    <Switch
                      label={t('display.show', { page: pageName(page) })}
                      checked={!p.hiddenPages.includes(page)}
                      onChange={show =>
                        p.setHiddenPages(show ? p.hiddenPages.filter(x => x !== page) : [...p.hiddenPages, page])
                      }
                    />
                    <span className="grow">{pageName(page)}</span>
                    <button
                      className="icon-btn"
                      aria-label={t('display.moveUp', { page: pageName(page) })}
                      disabled={i === 0}
                      onClick={() => p.setPageOrder(moveInGroup(p.pageOrder, page, -1))}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={t('display.moveDown', { page: pageName(page) })}
                      disabled={i === group.pages.length - 1}
                      onClick={() => p.setPageOrder(moveInGroup(p.pageOrder, page, 1))}
                    >
                      <ArrowDown size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>
    </>
  );
}

/** The admin's view of the household, when there is one: everyone's accounts, or only their own part. */
function HouseholdViewSetting() {
  const people = useHouseholdPeople();
  const { t } = useTranslation('accounts');
  if (!people) return null;
  return (
    <Row title={t('owners.view')} hint={t('owners.viewHint')}>
      <HouseholdViewSwitch />
    </Row>
  );
}
