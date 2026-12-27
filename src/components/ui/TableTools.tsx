// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One toolbar for every searchable, paged table, so all tables behave alike. Callers sort the whole list before paging.
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal } from 'lucide-react';
import { type ReactNode, type Ref, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { reducedMotion } from '../../lib/motion';
import { SelectField } from './SelectField';

export type PagerProps = {
  /** Accessible name of the pager's navigation landmark, e.g. "Holdings pages". */
  label: string;
  previousLabel: string;
  nextLabel: string;
  /** Zero-based. */
  page: number;
  pages: number;
  pageSize: number;
  /** Rows after search and filters; null while the first page loads. */
  total: number | null;
  onPage: (page: number) => void;
};

/** "1–25 of 80", with Previous and Next. Used at the top of a table and, for long lists, again below it. */
export function TablePager({ label, previousLabel, nextLabel, page, pages, pageSize, total, onPage }: PagerProps) {
  const { t } = useTranslation();
  const count =
    total === null
      ? '…'
      : total
        ? t('pager.range', { from: page * pageSize + 1, to: Math.min((page + 1) * pageSize, total), total })
        : t('pager.none');
  const nav = useRef<HTMLElement>(null);
  // Turning the page from below the list (its start is off screen) brings the list's start back into view: a shorter
  // page would otherwise leave you looking at whatever comes after the table.
  const turn = (to: number) => {
    onPage(to);
    const card = nav.current?.closest('.card');
    const top = card?.getBoundingClientRect().top ?? 0;
    if (card && top < 0) {
      const calm = reducedMotion();
      window.scrollTo({ top: window.scrollY + top - 72, behavior: calm ? 'auto' : 'smooth' });
    }
  };
  return (
    <nav ref={nav} className="table-pager" aria-label={label}>
      <span className="table-count">{count}</span>
      <button className="icon-btn" aria-label={previousLabel} disabled={page <= 0} onClick={() => turn(page - 1)}>
        <ChevronLeft size={16} />
      </button>
      <span className="page-of">{t('pager.pageOf', { page: page + 1, pages })}</span>
      <button className="icon-btn" aria-label={nextLabel} disabled={page >= pages - 1} onClick={() => turn(page + 1)}>
        <ChevronRight size={16} />
      </button>
    </nav>
  );
}

export function TableTools({
  title,
  actions,
  search,
  filters,
  filtersActive = false,
  pageSize,
  pager,
}: {
  /** The heading, with any subtitle. */
  title: ReactNode;
  /** Beside the heading, e.g. Export. */
  actions?: ReactNode;
  search: {
    label: string;
    placeholder: string;
    value: string;
    onChange: (value: string) => void;
    inputRef?: Ref<HTMLInputElement>;
  };
  filters?: ReactNode;
  /** A filter narrows the list now: the folded filters on a phone say so on their button. */
  filtersActive?: boolean;
  pageSize?: { label: string; value: number; options: number[]; onChange: (size: number) => void };
  /** Null when the list below brings its own pages (one table per source). */
  pager: PagerProps | null;
}) {
  const { t } = useTranslation();
  // Phones: the filters and the page size fold behind one button, so the rows start near the top of the card.
  const [more, setMore] = useState(false);
  const moreId = useId();
  return (
    <div className="toolbar table-tools">
      <div className="table-tools-head">
        {title}
        <span className="grow" />
        {actions}
      </div>
      <div className="table-tools-controls">
        <label className="search">
          <Search size={15} />
          <input
            ref={search.inputRef}
            aria-label={search.label}
            placeholder={search.placeholder}
            // A search takes names and ticker symbols as typed: no capital first letter, no autocorrect.
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            value={search.value}
            onChange={e => search.onChange(e.target.value)}
          />
        </label>
        {(filters || pageSize) && (
          <button
            type="button"
            className={`table-tools-toggle${filtersActive ? ' active' : ''}`}
            aria-expanded={more}
            aria-controls={moreId}
            onClick={() => setMore(!more)}
          >
            <SlidersHorizontal size={15} aria-hidden />
            {/* With nothing to filter by, the button says what it does hold: how many rows a page shows. */}
            {filters ? t('tableTools.filters') : t('tableTools.rows')}
            {filtersActive && <span className="table-tools-dot" title={t('tableTools.active')} />}
            {filtersActive && <span className="sr-only">{t('tableTools.active')}</span>}
          </button>
        )}
        <div id={moreId} className={`table-tools-more${more ? ' open' : ''}`}>
          {filters}
          {pageSize && (
            <SelectField
              label={pageSize.label}
              value={String(pageSize.value)}
              onChange={size => {
                pageSize.onChange(Number(size));
                // Holding only the page size, the panel has done its work once one is chosen.
                if (!filters) setMore(false);
              }}
              options={pageSize.options.map(size => ({
                value: String(size),
                label: t('pager.perPage', { count: size }),
              }))}
            />
          )}
        </div>
        {pager && <TablePager {...pager} />}
      </div>
    </div>
  );
}
