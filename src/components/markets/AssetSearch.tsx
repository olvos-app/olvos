// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Find any listed asset as you type: a combobox over the local catalogue and the price service.
import '../../i18n/text/markets';

import { Loader2, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { type MarketAsset, searchMarkets } from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';

const WAIT_MS = 250;

/** Assets already known here (held or watched) whose symbol or name holds the text, without asking anyone. */
function knownMatches(known: MarketAsset[], query: string) {
  const text = query.toLowerCase();
  const seen = new Set<string>();
  return known
    .filter(asset => asset.symbol.toLowerCase().startsWith(text) || asset.name.toLowerCase().includes(text))
    .filter(asset => !seen.has(asset.symbol) && !!seen.add(asset.symbol))
    .slice(0, 6);
}

export function AssetSearch({
  onPick,
  known = [],
  label: labelProp,
  placeholder: placeholderProp,
  autoFocus = false,
  initial = '',
}: {
  onPick: (asset: MarketAsset) => void;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
  initial?: string;
  /** Held or watched assets: matched on the device first, so your own are found when the price service finds nothing. */
  known?: MarketAsset[];
}) {
  const { t } = useTranslation('markets');
  const label = labelProp ?? t('search.label');
  const placeholder = placeholderProp ?? t('search.placeholder');
  const [text, setText] = useState(initial);
  const [results, setResults] = useState<MarketAsset[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const list = useId();
  const latest = useRef(0);
  // Read when the text changes, not a reason to search again when the list it comes from is rebuilt.
  const knownRef = useRef(known);
  knownRef.current = known;

  useEffect(() => {
    const query = text.trim();
    if (!query) {
      setResults([]);
      setMessage('');
      setLoading(false);
      return;
    }
    const ticket = ++latest.current;
    const mine = knownMatches(knownRef.current, query);
    // Your own at once; the price service's answers follow them.
    setResults(mine);
    setActive(0);
    setMessage('');
    setLoading(true);
    const timer = setTimeout(() => {
      searchMarkets(query)
        .then(({ results: found, online }) => {
          if (ticket !== latest.current) return; // a newer search is on its way: drop this one
          const all = [...mine, ...found.filter(asset => !mine.some(m => m.symbol === asset.symbol))];
          setResults(all);
          setMessage(all.length ? '' : online ? t('search.nothingFound', { query }) : t('search.offline'));
        })
        .catch(error => ticket === latest.current && !mine.length && setMessage((error as Error).message))
        .finally(() => ticket === latest.current && setLoading(false));
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [text, t]);

  function pick(asset: MarketAsset) {
    setOpen(false);
    setText('');
    onPick(asset);
  }
  const showing = open && text.trim().length > 0 && (results.length > 0 || !!message);
  const optionId = (i: number) => `${list}-${i}`;

  return (
    <div className="asset-search">
      <span className="asset-search-field">
        {loading ? <Loader2 size={16} className="spin" aria-hidden /> : <Search size={16} aria-hidden />}
        <input
          role="combobox"
          aria-label={label}
          aria-expanded={showing}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={showing && results.length ? optionId(active) : undefined}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={text}
          onChange={e => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              if (results.length) {
                setActive((active + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length);
              }
            } else if (e.key === 'Enter' && showing && results[active]) {
              e.preventDefault();
              pick(results[active]);
            } else if (e.key === 'Escape' && showing) {
              e.preventDefault();
              e.stopPropagation(); // inside a dialog, the first Escape closes only the list
              setOpen(false);
            }
          }}
        />
      </span>
      {showing && (
        <ul className="asset-results" id={list} role="listbox" aria-label={t('search.results', { label })}>
          {results.map((asset, i) => (
            <li
              key={asset.symbol}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              // Picking happens before the input's blur closes the list.
              onMouseDown={e => {
                e.preventDefault();
                pick(asset);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="asset-result-name">
                <strong>{asset.name}</strong>
                <small>
                  {asset.symbol}
                  {asset.exchange && `, ${asset.exchange}`}
                </small>
              </span>
              <span className="chip">{assetClassName(asset.kind)}</span>
            </li>
          ))}
          {message && (
            <li className="asset-results-empty" role="presentation">
              {message}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
