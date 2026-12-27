// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The investment a plan line buys: held ones first, then any listed asset; free text needn't be a listed asset.
import '../../i18n/text/monthly';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ASSET_CLASSES } from '../../../shared/investments/assets.mjs';
import { type MarketAsset, searchMarkets } from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';
import type { Holding, Portfolio } from '../../lib/investments';
import { CopiedAvatar, HoldingAvatar } from '../identity/Avatar';

const WAIT_MS = 250;
const HELD_SHOWN = 6;

/** What picking an option tells the line. */
export type InvestmentChoice = {
  name: string;
  symbol?: string;
  symbolCurrency?: string;
  isin?: string;
  assetClass?: string | null;
  /** Accounts it is held in, to compare the plan with. */
  accountIds?: string[];
  /** The currency it is bought in, when known. */
  currency?: string;
};

type Option = {
  id: string;
  group: 'held' | 'portfolios' | 'search';
  title: string;
  detail: string;
  chip?: string;
  /** What its picture is looked up by: a listing, or a portfolio's name for letters. */
  avatar: { symbol: string | null; name: string; crypto?: boolean; isin?: string | null; picture?: string | null };
  choice: InvestmentChoice;
};

/** A class the plan can keep (shared/investments/assets.mjs), or none. */
const known = (assetClass: string | null | undefined) =>
  assetClass && Object.hasOwn(ASSET_CLASSES, assetClass) ? assetClass : null;

const matches = (query: string, ...texts: (string | null | undefined)[]) =>
  texts.some(text => text?.toLowerCase().includes(query.toLowerCase()));

export function InvestmentPicker({
  value,
  label,
  holdings,
  portfolios,
  onType,
  onPick,
}: {
  value: string;
  label: string;
  holdings: Holding[];
  portfolios: Portfolio[];
  onType: (text: string) => void;
  onPick: (choice: InvestmentChoice) => void;
}) {
  const { t } = useTranslation('monthly');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<MarketAsset[]>([]);
  const list = useId();
  const latest = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const query = value.trim();

  // Listed assets for what's typed, after a pause; held ones come from what's already loaded.
  useEffect(() => {
    // Counted before anything is asked, so clearing the search also drops an answer still on its way.
    const ticket = ++latest.current;
    if (!open || query.length < 2) {
      setFound([]);
      return;
    }
    const timer = setTimeout(() => {
      searchMarkets(query)
        .then(({ results }) => ticket === latest.current && setFound(results))
        .catch(() => ticket === latest.current && setFound([]));
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [query, open]);

  const held: Option[] = holdings
    .filter(h => !query || matches(query, h.symbol, h.name, h.isin))
    .slice(0, HELD_SHOWN)
    .map(h => ({
      id: `held:${h.key}`,
      group: 'held',
      title: h.symbol || h.name,
      detail: [h.symbol ? h.name : null, h.sources.map(s => s.name).join(', ')].filter(Boolean).join(', '),
      chip: assetClassName(h.assetClass),
      avatar: { symbol: h.symbol, name: h.name, crypto: h.assetClass === 'Crypto', isin: h.isin },
      choice: {
        name: h.symbol || h.name,
        symbol: h.symbol ?? undefined,
        symbolCurrency: h.listings?.[0]?.currency ?? undefined,
        isin: h.isin ?? undefined,
        assetClass: known(h.assetClass),
        accountIds: h.sources.map(s => s.id),
        currency: h.listings?.[0]?.currency ?? undefined,
      },
    }));
  const copied: Option[] = portfolios
    .filter(p => p.copied && (!query || matches(query, p.name)))
    .slice(0, HELD_SHOWN)
    .map(p => ({
      id: `portfolio:${p.key}`,
      group: 'portfolios',
      title: p.name,
      detail: t('picker.copiedOn', { source: p.source.name }),
      avatar: { symbol: null, name: p.name, picture: p.avatar ?? null },
      choice: { name: p.name, assetClass: 'Copy', accountIds: [p.source.id], currency: p.source.currency },
    }));
  const heldSymbols = new Set(holdings.map(h => h.symbol).filter(Boolean));
  const searched: Option[] = found
    .filter(asset => !heldSymbols.has(asset.symbol))
    .slice(0, 8)
    .map(asset => ({
      id: `search:${asset.symbol}`,
      group: 'search',
      title: asset.symbol,
      detail: [asset.name, asset.exchange].filter(Boolean).join(', '),
      chip: assetClassName(asset.kind),
      avatar: { symbol: asset.symbol, name: asset.name, crypto: asset.kind === 'Crypto', isin: asset.isin },
      choice: {
        name: asset.symbol,
        symbol: asset.symbol,
        symbolCurrency: asset.currency ?? undefined,
        isin: asset.isin ?? undefined,
        assetClass: known(asset.kind),
        currency: asset.currency ?? undefined,
      },
    }));
  const options = [...held, ...copied, ...searched];
  const showing = open && options.length > 0;
  // The list sits in the form, under the field: brought into view when it opens, whatever the dialog's scroll.
  useEffect(() => {
    if (showing) listRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [showing]);
  const optionId = (i: number) => `${list}-${i}`;
  const heading = { held: t('picker.held'), portfolios: t('picker.portfolios'), search: t('picker.search') };

  function pick(option: Option) {
    setOpen(false);
    onPick(option.choice);
  }

  return (
    <span className="investment-picker">
      <span className="plan-input">
        <input
          role="combobox"
          aria-label={label}
          aria-expanded={showing}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={showing ? optionId(Math.min(active, options.length - 1)) : undefined}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={e => {
            onType(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              if (options.length) {
                setActive((active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
              }
            } else if (e.key === 'Enter' && showing && options[active]) {
              e.preventDefault();
              pick(options[active]);
            } else if (e.key === 'Escape' && showing) {
              e.preventDefault();
              e.stopPropagation(); // inside a dialog, the first Escape closes only the list
              setOpen(false);
            }
          }}
        />
      </span>
      {showing && (
        <div
          ref={listRef}
          className="asset-results investment-picker-list"
          id={list}
          role="listbox"
          aria-label={t('picker.results', { label })}
        >
          {(['held', 'portfolios', 'search'] as const).map(group => {
            const members = options.map((option, i) => ({ option, i })).filter(({ option }) => option.group === group);
            if (!members.length) return null;
            return (
              <div key={group} role="group" aria-labelledby={`${list}-${group}`}>
                <div id={`${list}-${group}`} className="investment-picker-group">
                  {heading[group]}
                </div>
                {members.map(({ option, i }) => (
                  <div
                    key={option.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    className={`investment-picker-option${i === active ? ' active' : ''}`}
                    // Picking happens before the input's blur closes the list.
                    onMouseDown={e => {
                      e.preventDefault();
                      pick(option);
                    }}
                    onMouseEnter={() => setActive(i)}
                  >
                    {option.group === 'portfolios' ? (
                      <CopiedAvatar name={option.avatar.name} avatar={option.avatar.picture} size={28} />
                    ) : (
                      <HoldingAvatar {...option.avatar} size={28} />
                    )}
                    <span className="asset-result-name">
                      <strong>{option.title}</strong>
                      {option.detail && <small>{option.detail}</small>}
                    </span>
                    {option.chip && <span className="chip">{option.chip}</span>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </span>
  );
}
