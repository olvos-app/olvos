// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Change a transaction's category, optionally with a rule for similar ones and a live count of what it changes.
import '../../i18n/text/category';

import * as Popover from '@radix-ui/react-popover';
import type { TFunction } from 'i18next';
import { Check, Pencil } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { api, type Transaction } from '../../lib/api';
import { categoryName, categoryOptions } from '../../lib/categoryName';
import { colorFor } from '../../lib/model';
import { Button, buttonVariants } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Segmented } from '../ui/ui';

let categoryList: Promise<string[]> | null = null;
export const loadCategories = () =>
  (categoryList ??= api<{ categories: string[] }>('categories')
    .then(d => d.categories)
    .catch(e => {
      // Asked again next time.
      categoryList = null;
      throw e;
    }));

/** What a rule would cover (see server/cashflow/categorization.mjs similar()). */
export type Similar = { match: string; count: number; uncategorized: number; manual: number; examples: string[] };

/** A short summary of what a rule changes, e.g. "6 transactions, 4 without a category". */
function similarSummary(t: TFunction<'category'>, s: Similar, member = false) {
  if (!s.count) return t(member ? 'noneYetNow' : 'noneYet');
  const parts = [t('transactions', { count: s.count })];
  if (s.uncategorized) parts.push(t('withoutCategory', { count: s.uncategorized }));
  if (s.manual) parts.push(t('byHand', { count: s.manual }));
  return parts.join(', ');
}

export function CategoryEditor({
  transaction: t,
}: {
  transaction: Transaction & { counterparty?: string; categoryManual?: boolean; originalKind?: string };
}) {
  const { t: text } = useTranslation('category');
  const { reload } = useData();
  const [open, setOpen] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState(t.category);
  const [remember, setRemember] = useState(true);
  const member = useIsMember();
  const [match, setMatch] = useState('');
  const [similar, setSimilar] = useState<Similar | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Chosen or typed since it was opened: a suggestion that comes later never changes it.
  const touched = useRef(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    touched.current = false;
    setCategory(t.category);
    setError('');
    loadCategories()
      .then(found => live && setCategories(found))
      .catch(e => live && setError((e as Error).message));
    setSimilar(null);
    // The server suggests the merchant's name (without bank prefixes or card numbers) shared by similar ones.
    api<Similar>('categories/similar', { id: t.id })
      .then(s => {
        if (!live || touched.current) return;
        setMatch(s.match);
        setSimilar(s);
        setRemember(s.count > 1);
      })
      .catch(() => live && !touched.current && setMatch(''));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- starts from the payment as it was when opened
  }, [open]);

  // Edited text: count again (after a short pause in typing).
  useEffect(() => {
    if (!open || !remember || similar?.match === match.trim()) return;
    const text = match.trim();
    if (text.length < 3) return setSimilar(null);
    let live = true; // an answer about earlier text never replaces the newer one's
    const timer = setTimeout(() => {
      api<Similar>('categories/similar', { match: text })
        .then(found => live && setSimilar(found))
        .catch(() => live && setSimilar(null));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of the text or the choice counts again
  }, [match, remember]);

  async function save() {
    setSaving(true);
    setError('');
    try {
      await api('transactions/category', { id: t.id, category, match: remember ? match : '' });
      setOpen(false);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  // Real transfers and investment contributions are not spending; ones Olvos classified can be changed back.
  if ((t.kind === 'Transfer' || t.kind === 'Contribution') && !t.originalKind) {
    return <span className="chip">{t.category}</span>;
  }
  // A split has several categories: the chip says so, and the transaction's details change it.
  if (t.splits) return <span className="chip category-chip">{text('split', { count: t.splits.length })}</span>;
  const tooShort = remember && match.trim().length < 3;
  // What the text as it stands matches; nothing while it is counted again.
  const counted = similar?.match === match.trim() ? similar : null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={`chip category-chip${t.category === 'Uncategorized' ? ' uncategorized' : ''}`}
        aria-label={text('change', { category: categoryName(t.category) })}
      >
        <i style={{ background: colorFor(t.category) }} />
        {categoryName(t.category)}
        <Pencil size={11} className="chip-edit" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="category-pop category-edit"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          <strong>{text('category')}</strong>
          <SelectField
            label={text('category')}
            value={category !== 'Uncategorized' && categories.includes(category) ? category : ''}
            onChange={setCategory}
            placeholder={text('choose')}
            options={categoryOptions(categories.filter(c => c !== 'Uncategorized'))}
          />
          <Segmented
            label={text('scope')}
            value={remember ? 'similar' : 'one'}
            options={[
              { value: 'one', label: text('onlyThis') },
              { value: 'similar', label: text('similar') },
            ]}
            onChange={scope => {
              touched.current = true;
              setRemember(scope === 'similar');
            }}
          />
          {remember && (
            <div className="similar-box">
              <label>
                <span className="form-hint">{text('containing')}</span>
                <input
                  aria-label={text('textToMatch')}
                  value={match}
                  onChange={e => {
                    touched.current = true;
                    setMatch(e.target.value);
                  }}
                  maxLength={80}
                />
              </label>
              {tooShort ? (
                <p className="form-hint">{text('tooShort')}</p>
              ) : (
                counted &&
                counted.examples.length > 1 && (
                  <ul className="similar-examples" aria-label={text('examples')}>
                    {counted.examples.slice(0, 3).map(x => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                )
              )}
              {/* In a household, rules are the admin's: a member sorts the similar ones they have now. */}
              <p className="form-hint">{text(member ? 'rememberNow' : 'remember')}</p>
            </div>
          )}
          {error && <p className="form-error">{error}</p>}
          <div className="form-actions">
            {/* Beside Save, so what it covers is in sight even where the panel scrolls. */}
            {remember && !tooShort && counted && (
              <p className="similar-count" role="status">
                {similarSummary(text, counted, member)}
              </p>
            )}
            <Popover.Close className={buttonVariants({ variant: 'secondary' })} data-variant="secondary">
              {text('cancel')}
            </Popover.Close>
            <Button
              variant="primary"
              disabled={saving || category === 'Uncategorized' || !categories.includes(category) || tooShort}
              onClick={() => void save()}
            >
              <Check size={14} /> {saving ? text('saving') : text('save')}
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
