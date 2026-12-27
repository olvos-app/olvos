// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Add a holding by hand (asset, quantity, price) whose value then follows the market; lists hand entries for removal.
import '../../i18n/text/addholding';

import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import {
  addHolding,
  getHoldingEntries,
  getHoldingPrices,
  getMarketChart,
  type HoldingEntry,
  type HoldingPrice,
  type MarketAsset,
  type PensionPot,
  type PriceFeed,
  removeHoldingEntry,
  setHoldingPrice,
} from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';
import { currencyOrder } from '../../lib/currencies';
import { shortDate } from '../../lib/model';
import { amountText, decimalText, editableText, plainDecimal } from '../../lib/numbers.mjs';
import { AssetSearch } from '../markets/AssetSearch';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { SampleRefusal } from '../ui/SampleRefusal';
import { SelectField } from '../ui/SelectField';
import { Dialog, Segmented } from '../ui/ui';
import { PriceFeedForm } from './PriceFeedForm';

const toNumber = (text: string) => Number(decimalText(text));

export function AddHolding({
  initial = null,
  prefill,
  byName = false,
  startSide = 'buy',
  potAccountId,
  onSaved,
  onClose,
}: {
  initial?: MarketAsset | null;
  /** From the investment plan: the amount bought (in `prefill.currency`) and the day of the last buy. */
  prefill?: { amount: number; currency: string; date: string };
  /** Opens on a fund added by name and code (a pension pot's funds), not the market search. */
  byName?: boolean;
  /** From a holding's own page: a new price or a buy of that fund. */
  startSide?: 'buy' | 'price';
  /** The account the fund is kept in, when that is a pension pot: chosen for it. */
  potAccountId?: string;
  onSaved?: (entryId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('addholding');
  const member = useIsMember();
  const { reload, workspace } = useData();
  const { format, unitPrice, units: unitsText, currency: reporting } = usePreferences();
  const [asset, setAsset] = useState<MarketAsset | null>(initial);
  // Bought or sold change how many are held; a new price only values them (for funds no price service knows).
  const [side, setSide] = useState<'buy' | 'sell' | 'price'>(startSide);
  // Units bought into a pension: who paid for them. Not said unless chosen.
  const [paidBy, setPaidBy] = useState<'none' | 'you' | 'employer'>('none');
  // Which pension pot the units go into or come out of: none (the "Added by hand" account), one named before, or new.
  const [potChoice, setPotChoice] = useState('none');
  const [potName, setPotName] = useState('');
  const [pots, setPots] = useState<PensionPot[]>([]);
  // A sale comes out of a pot that holds the units: a new one, named for a buy, is no choice for it.
  useEffect(() => {
    if (side !== 'buy') setPotChoice(choice => (choice === 'new' ? 'none' : choice));
  }, [side]);
  /** A fund no exchange lists (a pension or insurance fund): its buys can say who paid. */
  const unlisted = asset?.kind === 'Fund' && !asset.exchange;
  const [custom, setCustom] = useState<{ name: string; code: string } | null>(byName ? { name: '', code: '' } : null);
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState(initial?.currency ?? '');
  const [date, setDate] = useState(prefill?.date ?? localDate());
  const [priced, setPriced] = useState<string | null>(null);
  // Today's quote, kept apart from the price of the trade: it only fills an untouched price for a trade dated today.
  const [quote, setQuote] = useState<{ symbol: string; price: number } | null>(null);
  const typed = useRef(false);
  const [error, setError] = useState('');
  const [removeError, setRemoveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [entries, setEntries] = useState<HoldingEntry[] | null>(null);
  const [prices, setPrices] = useState<HoldingPrice[]>([]);
  const [feedDraft, setFeedDraft] = useState<{ symbol: string; feed: PriceFeed } | null>(null);
  const priceFeed =
    feedDraft?.symbol === asset?.symbol && feedDraft?.feed.currency === currency ? feedDraft.feed : undefined;
  const loadEntries = () =>
    Promise.all([getHoldingEntries(), getHoldingPrices()])
      .then(([r, p]) => {
        setEntries(r.entries);
        setPots(r.pots ?? []);
        setPrices(p.prices);
      })
      .catch(() => setEntries([]));
  useEffect(() => void loadEntries(), []);
  // Opened from a fund kept in a pot: that pot, once the pots are known, unless one was chosen already.
  const potId = pots.find(p => p.accountId === potAccountId)?.id;
  useEffect(() => {
    if (potId) setPotChoice(choice => (choice === 'none' ? potId : choice));
  }, [potId]);

  // What was entered for one asset (its price above all) is never carried to another; choosing the same one again keeps it.
  const last = useRef(initial?.symbol);
  /** `heldIn`: the currency a holding already kept by hand is in. */
  function pick(next: MarketAsset, heldIn?: string) {
    if (last.current && (last.current !== next.symbol || (heldIn && currency && currency !== heldIn))) {
      typed.current = false;
      setPrice('');
      setQuote(null);
      setCurrency(next.currency ?? '');
      // Units worked out from a plan's amount were at the other asset's price.
      if (prefill) setQuantity('');
    }
    if (heldIn) setCurrency(heldIn);
    last.current = next.symbol;
    setAsset(next);
  }

  // The current price and its currency fill the form; both can be changed (a past buy had another price).
  useEffect(() => {
    if (!asset) return;
    // A fund no exchange lists keeps the currency and price it is given: its code is its own, and a quote for the same
    // letters elsewhere is another security's.
    if (asset.kind === 'Fund' && !asset.exchange) {
      setPriced('');
      return;
    }
    let live = true;
    setPriced(null);
    getMarketChart(asset.symbol, '1m')
      .then(chart => {
        if (!live) return;
        setCurrency(chart.currency);
        setQuote({ symbol: asset.symbol, price: chart.price });
        // An amount from the plan becomes units at today's price (in the same currency only); the fill can be edited.
        if (prefill && prefill.currency === chart.currency && chart.price > 0) {
          setQuantity(q => q || String(Number(plainDecimal(prefill.amount / chart.price, 6))));
        }
        setPriced(chart.at ? shortDate(chart.at) : t('now'));
      })
      .catch(() => live && setPriced(''));
    return () => {
      live = false;
    };
  }, [asset]); // eslint-disable-line react-hooks/exhaustive-deps -- the prefill is fixed when the dialog opens

  // A price the person typed is theirs; a quote never replaces it, and is no trade's price on an earlier day.
  useEffect(() => {
    if (typed.current || !quote || quote.symbol !== asset?.symbol) return;
    // A plan's record opens on its own day and turns its amount into units at the quote, as the plan estimates.
    setPrice(date === localDate() || date === prefill?.date ? editableText(quote.price) : '');
  }, [quote, date, asset?.symbol]); // eslint-disable-line react-hooks/exhaustive-deps -- the prefill is fixed when the dialog opens

  const units = toNumber(quantity);
  // Money in the region's format ("1,500" is 1500 where a comma groups); a quote or a feed's price is put in the field
  // in that format too, so an edit to it reads back right.
  const each = Number(amountText(price));
  const total = Number.isFinite(units) && Number.isFinite(each) ? units * each : 0;

  async function save() {
    if (!asset) return setError(t('errors.asset'));
    if (side === 'price') return savePrice();
    if (!(units > 0)) return setError(t('errors.quantity'));
    if (!(each >= 0) || !price.trim()) return setError(t('errors.price'));
    if (!currency) return setError(t('errors.currency'));
    if (side === 'buy' && unlisted && potChoice === 'new' && !potName.trim()) return setError(t('errors.potName'));
    setSaving(true);
    setError('');
    try {
      const result = await addHolding({
        symbol: asset.symbol,
        name: asset.name,
        assetClass: asset.kind || null,
        exchange: asset.exchange,
        currency,
        quantity: side === 'sell' ? -units : units,
        price: each,
        date,
        priceFeed,
        ...(side === 'buy' && unlisted && paidBy !== 'none' ? { contributor: paidBy } : {}),
        ...(side === 'buy' && unlisted && potChoice === 'new' ? { pot: { name: potName } } : {}),
        ...(unlisted && potChoice !== 'none' && potChoice !== 'new' ? { pot: { id: potChoice } } : {}),
      });
      onSaved?.(result.entryId);
      await reload();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  async function savePrice() {
    if (!(each > 0)) return setError(t('errors.price'));
    if (!currency) return setError(t('errors.currency'));
    setSaving(true);
    setError('');
    try {
      await setHoldingPrice({ symbol: asset!.symbol, name: asset!.name, currency, price: each, date, priceFeed });
      await reload();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  // Purchases, sales and prices in one list, newest first; a price is named after its holding.
  const names = new Map((entries ?? []).map(e => [e.symbol, e.name]));
  const listed = [
    ...(entries ?? []).map(e => ({ ...e, type: 'trade' as const })),
    ...prices.map(p => ({
      ...p,
      name: names.get(p.symbol) ?? p.symbol,
      quantity: 0,
      accountId: '',
      type: 'price' as const,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  // Its class and listing as last said: buying more must not change what it is.
  const newest = [...(entries ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const held = [...new Map((entries ?? []).map(e => [`${e.symbol}:${e.currency}`, e])).values()].map(h => {
    const same = newest.filter(e => e.symbol === h.symbol && e.currency === h.currency);
    return {
      symbol: h.symbol,
      name: h.name,
      currency: h.currency,
      kind: same.find(e => e.assetClass)?.assetClass ?? '',
      exchange: same.find(e => e.exchange)?.exchange ?? null,
    };
  });
  async function remove(id: string) {
    setRemoveError('');
    try {
      await removeHoldingEntry(id);
      await Promise.all([reload(), loadEntries()]);
    } catch (e) {
      setRemoveError((e as Error).message);
    }
  }
  const code = custom?.code.trim().toUpperCase().replace(/\s+/g, '') ?? '';
  const codeValid = /^[A-Z0-9][A-Z0-9.\-=^]{0,23}$/.test(code);

  const demo = workspace?.demo;
  return (
    // Guarded: what's typed is asked about before an outside tap or Back throws it away; adding closes it.
    <Dialog title={startSide === 'price' ? t('price') : t('title')} onClose={onClose} guard>
      {demo ? (
        <SampleRefusal text={t(member ? 'demoMember' : 'demo')} member={member} onClose={onClose} />
      ) : (
        <>
          {asset ? (
            <div className="picked-asset">
              <span>
                <strong>{asset.name}</strong>
                <small>
                  {[asset.symbol, asset.exchange, asset.kind && assetClassName(asset.kind)].filter(Boolean).join(', ')}
                </small>
              </span>
              <button className="text-button" onClick={() => setAsset(null)}>
                {t('change')}
              </button>
            </div>
          ) : (
            <>
              <AssetSearch onPick={next => pick(next)} autoFocus label={t('asset')} />
              {/* Hand-held entries: how a new price is added for a fund the search can't find. */}
              {held.length > 0 && (
                <p className="held-picks" role="group" aria-label={t('held')}>
                  {held.map(h => (
                    <button
                      key={`${h.symbol}:${h.currency}`}
                      type="button"
                      className="chip"
                      onClick={() => pick(h, h.currency)}
                    >
                      {h.name}
                    </button>
                  ))}
                </p>
              )}
              {/* Pension and insurance funds aren't in any exchange list: add them by name and code. */}
              {custom ? (
                <div className="custom-asset">
                  <label className="plan-field">
                    {t('name')}
                    <span className="plan-input">
                      <input
                        aria-label={t('fundName')}
                        value={custom.name}
                        onChange={e => setCustom({ ...custom, name: e.target.value })}
                        placeholder={t('namePlaceholder')}
                      />
                    </span>
                  </label>
                  <label className="plan-field">
                    {t('code')}
                    <span className="plan-input">
                      <input
                        aria-label={t('code')}
                        value={custom.code}
                        onChange={e => setCustom({ ...custom, code: e.target.value })}
                        placeholder={t('codePlaceholder')}
                      />
                    </span>
                  </label>
                  <Button
                    variant="secondary"
                    type="button"

                    disabled={!custom.name.trim() || !codeValid}
                    onClick={() => {
                      pick({
                        symbol: code,
                        name: custom.name.trim(),
                        kind: 'Fund',
                        exchange: null,
                        currency: null,
                      });
                      // A fund no exchange lists is most often priced in the money the workspace reports in; it can be
                      // changed.
                      setCurrency(was => was || reporting);
                      setCustom(null);
                    }}
                  >
                    {t('useFund')}
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  className="text-button custom-asset-link"
                  onClick={() => setCustom({ name: '', code: '' })}
                >
                  {t('addFund')}
                </button>
              )}
            </>
          )}
          <div className="holding-form">
            <Segmented
              label={t('what')}
              value={side}
              options={[
                { value: 'buy', label: t('buy') },
                { value: 'sell', label: t('sell') },
                { value: 'price', label: t('price') },
              ]}
              onChange={setSide}
            />
            {side !== 'price' && (
              <label className="plan-field">
                {t('howMany')}
                <span className="plan-input">
                  <input
                    inputMode="decimal"
                    aria-label={t('howMany')}
                    value={quantity}
                    onChange={e => setQuantity(e.target.value)}
                    placeholder="0"
                  />
                </span>
              </label>
            )}
            <label className="plan-field">
              {t('unitPrice')}
              <span className="plan-input">
                <input
                  inputMode="decimal"
                  aria-label={t('unitPrice')}
                  value={price}
                  onChange={e => {
                    typed.current = true;
                    setPrice(e.target.value);
                  }}
                  placeholder="0"
                />
                {currency && <span>{currency}</span>}
              </span>
              {priced === '' && <small>{side === 'price' ? t('unitPriceHint') : t('noPrice')}</small>}
              {priced && <small>{t('latest', { date: priced })}</small>}
            </label>
            {side !== 'price' && unlisted && (
              <>
                <label className="plan-field">
                  {t('pot')}
                  <SelectField
                    label={t('pot')}
                    value={potChoice}
                    onChange={setPotChoice}
                    options={[
                      { value: 'none', label: t('potNone') },
                      ...pots
                        .filter(p => !currency || p.currency === currency)
                        .map(p => ({ value: p.id, label: p.name })),
                      ...(side === 'buy' ? [{ value: 'new', label: t('potNew') }] : []),
                    ]}
                  />
                </label>
                {potChoice === 'new' && side === 'buy' && (
                  <label className="plan-field">
                    {t('potName')}
                    <span className="plan-input">
                      <input
                        aria-label={t('potName')}
                        value={potName}
                        maxLength={80}
                        onChange={e => setPotName(e.target.value)}
                        placeholder={t('potNamePlaceholder')}
                      />
                    </span>
                  </label>
                )}
              </>
            )}
            {side === 'buy' && unlisted && (
              // Named on screen like the fields beside it: "Me" alone doesn't say what it answers.
              <div className="plan-field full">
                <span aria-hidden="true">{t('paidBy')}</span>
                <Segmented
                  label={t('paidBy')}
                  value={paidBy}
                  options={[
                    { value: 'none', label: t('paidByNone') },
                    { value: 'you', label: t('paidByYou') },
                    { value: 'employer', label: t('paidByEmployer') },
                  ]}
                  onChange={setPaidBy}
                />
              </div>
            )}
            <label className="plan-field">
              {t('date')}
              <span className="plan-input">
                <input
                  type="date"
                  aria-label={t('date')}
                  value={date}
                  max={localDate()}
                  onChange={e => setDate(e.target.value)}
                />
              </span>
            </label>
            {asset && priced === '' && (
              <label className="plan-field">
                {t('currency')}
                <SelectField
                  label={t('currency')}
                  value={currency}
                  onChange={setCurrency}
                  options={currencyOrder().map(c => ({ value: c, label: c }))}
                />
              </label>
            )}
          </div>
          {asset && currency && (
            <PriceFeedForm
              key={`${asset.symbol}:${currency}`}
              symbol={asset.symbol}
              name={asset.name}
              currency={currency}
              held={held.some(entry => entry.symbol === asset.symbol && entry.currency === currency)}
              onTest={found => {
                // A dated price from the feed is the person's choice, as if typed.
                typed.current = true;
                setPrice(editableText(found.price));
                setDate(found.date);
              }}
              onChange={feed => setFeedDraft(feed ? { symbol: asset.symbol, feed } : null)}
              onUpdated={async () => {
                await Promise.all([reload(), loadEntries()]);
              }}
            />
          )}
          {side !== 'price' && total > 0 && currency && (
            <p className="muted">{t(side === 'sell' ? 'soldFor' : 'cost', { amount: format(total, currency) })}</p>
          )}
          {error && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}
          <div className="form-actions">
            <Button variant="secondary" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void save()}>
              {t(saving ? 'saving' : side === 'sell' ? 'saveSale' : side === 'price' ? 'savePrice' : 'add')}
            </Button>
          </div>
        </>
      )}
      {listed.length > 0 && (
        <section className="holding-entries" aria-label={t('entries')}>
          <h3>{t('entries')}</h3>
          {removeError && (
            <div className="alert error" role="alert">
              {removeError}
            </div>
          )}
          <ul>
            {listed.map(entry => (
              <li key={entry.id}>
                <span className="date-tile" aria-label={shortDate(entry.date)}>
                  <small>
                    {new Date(`${entry.date}T12:00:00`).toLocaleDateString(appLocale(), { month: 'short' })}
                  </small>
                  <strong>{Number(entry.date.slice(8, 10))}</strong>
                </span>
                <span className="holding-entry-what">
                  <strong>{entry.name}</strong>
                  <small>
                    {entry.type === 'price'
                      ? t('entryPrice', { amount: unitPrice(entry.price, entry.currency) })
                      : t(entry.quantity < 0 ? 'entrySold' : 'entryBought', {
                          quantity: unitsText(Math.abs(entry.quantity)),
                          amount: unitPrice(entry.price, entry.currency),
                        })}
                  </small>
                </span>
                <ConfirmStep
                  trigger={ask => (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={t(
                        entry.type === 'price' ? 'removePrice' : entry.quantity < 0 ? 'removeSale' : 'removePurchase',
                        { name: entry.name, date: shortDate(entry.date) },
                      )}
                      onClick={ask}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                  note={t(entry.type === 'price' ? 'removePriceNote' : 'removeTradeNote')}
                  action={t('remove')}
                  onConfirm={() => remove(entry.id)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </Dialog>
  );
}
