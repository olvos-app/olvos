// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sort uncategorised transactions by merchant group (bank prefixes, card numbers ignored); each choice becomes a rule.
import '../../i18n/text/sort';

import { Check, Sparkles, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SPENDING_CATEGORIES, TRANSFER_CATEGORIES } from '../../../shared/cashflow/categories.mjs';
import { useIsMember } from '../../app/auth';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { api, resetCategory } from '../../lib/api';
import { categoryName, categoryOptions } from '../../lib/categoryName';
import { shortDate } from '../../lib/model';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog, Empty, ReadFailed } from '../ui/ui';
import { loadCategories } from './CategoryEditor';

type Group = {
  match: string;
  name: string;
  count: number;
  examples: string[];
  latest: string;
  totals: { currency: string; amount: string }[];
};
type Single = { id: string; description: string; date: string; amount: string; currency: string };
/** Lines an account's bank sent with no merchant at all: one choice gives the account a category for them. */
type Unnamed = { accountId: string; name: string; count: number; latest: string; total: string; currency: string };
type Groups = { total: number; ungrouped: number; groups: Group[]; singles: Single[]; unnamed?: Unnamed[] };
type Done = { category: string; updated: number; rule: boolean; ids?: string[]; undoWith?: Record<string, unknown> };
type Auto = { enabled: boolean; available: boolean };
const PAGE = 30;
// An account's category for nameless spending is a spending one: never income, never a transfer.
const SPENDING = SPENDING_CATEGORIES.filter(c => c !== 'Uncategorized' && !TRANSFER_CATEGORIES.has(c));

export function SortUncategorized({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation('sort');
  const { format } = usePreferences();
  const [data, setData] = useState<Groups | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [done, setDone] = useState<Record<string, Done>>({});
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const member = useIsMember();
  // Sorting by the AI provider set up for the assistant: whether it can run, and what the last run did.
  const [auto, setAuto] = useState<Auto | null>(null);
  const [autoSorted, setAutoSorted] = useState<number | null>(null);
  // The page is told once, on closing. A choice still being saved then tells it when it lands.
  const changed = useRef(false);
  const closed = useRef(false);
  const wrote = () => {
    changed.current = true;
    if (closed.current) onChanged();
  };
  const close = () => {
    closed.current = true;
    onClose();
    if (changed.current) onChanged();
  };
  const { navigate } = useRoute();

  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    try {
      const [names, groups] = await Promise.all([loadCategories(), api<Groups>('categories/groups')]);
      setCategories(names);
      setData(groups);
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    void load();
    api<Auto>('categories/auto', {})
      .then(setAuto)
      .catch(() => setAuto(null));
  }, []);

  async function sortForMe() {
    setBusy('auto');
    setError('');
    try {
      const result = await api<Auto & { sorted: number }>('categories/auto/run', {});
      setAutoSorted(result.sorted);
      if (result.sorted > 0) wrote();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function sortGroup(g: Group, category: string) {
    setBusy(g.match);
    setError('');
    try {
      // In a household a member's choice sorts their own transactions and makes no rule; it hands back which ones.
      const result = await api<{
        updated: number;
        ids?: string[];
        rule?: boolean;
        token?: string;
        replaced?: unknown;
        fell?: unknown[];
      }>('categories/rule', { match: g.match, category });
      wrote();
      // What the server needs to take it back exactly: the rule it replaced, or the member's sorting token.
      const undoWith = { token: result.token, ids: result.ids, replaced: result.replaced, fell: result.fell };
      setDone(d => ({
        ...d,
        [`g:${g.match}`]: { category, updated: result.updated, rule: result.rule !== false, ids: result.ids, undoWith },
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  async function sortSingle(s: Single, category: string) {
    setBusy(s.id);
    setError('');
    try {
      await api('transactions/category', { id: s.id, category });
      wrote();
      setDone(d => ({ ...d, [`s:${s.id}`]: { category, updated: 1, rule: false } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  // Undo a group on the server, which puts back exactly what the choice replaced (the rule it took the place of, or
  // each transaction as it was) and refuses when the rule was changed since.
  async function undo(g: Group) {
    setBusy(g.match);
    try {
      const entry = done[`g:${g.match}`];
      await api('categories/unrule', { match: g.match, category: entry?.category, ...entry?.undoWith });
      wrote();
      setDone(({ [`g:${g.match}`]: _removed, ...rest }) => rest);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function undoSingle(s: Single) {
    setBusy(s.id);
    try {
      await resetCategory(s.id);
      wrote();
      setDone(({ [`s:${s.id}`]: _removed, ...rest }) => rest);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  // One choice for all of an account's lines that came without a merchant, and for those still to come.
  async function sortUnnamed(u: Unnamed, category: string | null) {
    setBusy(`u:${u.accountId}`);
    setError('');
    try {
      const { updated } = await api<{ updated: number }>('categories/unnamed', { accountId: u.accountId, category });
      wrote();
      if (category) setDone(d => ({ ...d, [`u:${u.accountId}`]: { category, updated, rule: true } }));
      else setDone(({ [`u:${u.accountId}`]: _removed, ...rest }) => rest);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  const unnamed = member ? [] : (data?.unnamed ?? []);

  const sorted = Object.values(done).reduce((s, d) => s + d.updated, 0);
  const options = categoryOptions(categories.filter(c => c !== 'Uncategorized'));
  const rows: { group?: Group; single?: Single }[] = data
    ? [...data.groups.map(group => ({ group })), ...data.singles.map(single => ({ single }))]
    : [];
  const total = (g: Group) => g.totals.map(t => format(Number(t.amount), t.currency)).join(', ');

  return (
    <Dialog title={t('title')} wide onClose={close}>
      <p className="muted">{t(member ? 'introMember' : 'intro')}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {/* The household's rules are the admin's, so the offer to have them made is too. */}
      {data && rows.length > 0 && auto && !member && (
        <div className="sort-auto">
          <Sparkles size={16} aria-hidden />
          <span className="grow">
            {autoSorted !== null
              ? t('auto.done', { count: autoSorted })
              : auto.available && auto.enabled
                ? t('auto.offer')
                : t('auto.setUp')}
          </span>
          {auto.available && auto.enabled ? (
            <Button variant="primary" disabled={!!busy} onClick={() => void sortForMe()}>
              {busy === 'auto' ? t('auto.running') : t('auto.run')}
            </Button>
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                close();
                navigate('settings', 'assistant');
              }}
            >
              {t(auto.available ? 'auto.turnOn' : 'auto.settings')}
            </Button>
          )}
        </div>
      )}
      {failed && <ReadFailed what={t('readWhat')} onRetry={() => void load()} />}
      {!data ? (
        !failed && <LoadState label={t('loading')} rows={4} />
      ) : !rows.length && !unnamed.length ? (
        <Empty title={t('emptyTitle')}>{t('emptyBody')}</Empty>
      ) : (
        <>
          <p className="sort-progress" role="status">
            {sorted
              ? t('sorted', { sorted: Math.min(sorted, data.total), count: data.total })
              : t(data.singles.length ? 'summaryWithOthers' : 'summary', {
                  transactions: t('transactions', { count: data.total }),
                  merchants: t('merchants', { count: data.groups.length }),
                  others: t('others', { count: data.singles.length }),
                })}
          </p>
          {unnamed.length > 0 && (
            <ul className="sort-list sort-unnamed" aria-label={t('unnamed.label')}>
              {unnamed.map(u => {
                const result = done[`u:${u.accountId}`];
                return (
                  <li key={u.accountId} className={`sort-row${result ? ' done' : ''}`}>
                    <div className="sort-what">
                      <strong>
                        {t('unnamed.title', { account: u.name })}
                        <span className="chip">{u.count}</span>
                      </strong>
                      <small>{t('unnamed.hint')}</small>
                    </div>
                    <div className="sort-amount num">
                      {format(Number(u.total), u.currency)}
                      <small>{shortDate(u.latest)}</small>
                    </div>
                    <div className="sort-choice">
                      {result ? (
                        <span className="sort-done">
                          <Check size={14} /> {categoryName(result.category)}
                          <button
                            className="text-button"
                            disabled={!!busy}
                            onClick={() => void sortUnnamed(u, null)}
                            aria-label={t('undoLabel', { name: t('unnamed.title', { account: u.name }) })}
                          >
                            <Undo2 size={13} /> {t('undo')}
                          </button>
                        </span>
                      ) : (
                        <SelectField
                          label={t('categoryFor', { name: t('unnamed.title', { account: u.name }) })}
                          value=""
                          placeholder={busy === `u:${u.accountId}` ? t('saving') : t('choose')}
                          disabled={!!busy}
                          onChange={c => void sortUnnamed(u, c)}
                          options={categoryOptions(SPENDING)}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <ul className="sort-list">
            {rows.slice(0, shown).map(row => {
              const key = row.group ? `g:${row.group.match}` : `s:${row.single!.id}`;
              const result = done[key];
              return (
                <li key={key} className={`sort-row${result ? ' done' : ''}`}>
                  <div className="sort-what">
                    {row.group ? (
                      <>
                        <strong>
                          {row.group.name}
                          {row.group.count > 1 && <span className="chip">{row.group.count}</span>}
                        </strong>
                        <small title={row.group.examples.join('\n')}>{row.group.examples[0]}</small>
                      </>
                    ) : (
                      <>
                        <strong>{row.single!.description}</strong>
                        <small>{t('noMerchant')}</small>
                      </>
                    )}
                  </div>
                  <div className="sort-amount num">
                    {row.group ? total(row.group) : format(Number(row.single!.amount), row.single!.currency)}
                    <small>{shortDate(row.group ? row.group.latest : row.single!.date)}</small>
                  </div>
                  <div className="sort-choice">
                    {result ? (
                      <span className="sort-done">
                        <Check size={14} /> {categoryName(result.category)}
                        <button
                          className="text-button"
                          disabled={!!busy}
                          onClick={() => void (row.group ? undo(row.group) : undoSingle(row.single!))}
                          aria-label={t('undoLabel', { name: row.group?.name ?? row.single!.description })}
                        >
                          <Undo2 size={13} /> {t('undo')}
                        </button>
                      </span>
                    ) : (
                      <SelectField
                        label={t('categoryFor', { name: row.group ? row.group.name : row.single!.description })}
                        value=""
                        placeholder={busy === (row.group?.match ?? row.single!.id) ? t('saving') : t('choose')}
                        disabled={!!busy}
                        onChange={c => void (row.group ? sortGroup(row.group, c) : sortSingle(row.single!, c))}
                        options={options}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.length > shown && (
            <Button variant="secondary" className="wide" onClick={() => setShown(shown + PAGE)}>
              {t('showMore', { count: Math.min(PAGE, rows.length - shown) })}
            </Button>
          )}
        </>
      )}
      <div className="form-actions">
        <Button variant="primary" onClick={close}>
          {t('done')}
        </Button>
      </div>
    </Dialog>
  );
}
