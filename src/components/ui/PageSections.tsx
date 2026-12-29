// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Arrange any page: a preset, or shown, hidden and reordered sections, saved per page. Sections unknown to a saved
// layout appear at the end, so it never hides new features.
import { ArrowDown, ArrowUp, GripVertical, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { hashFor } from '../../../shared/app/routes.mjs';
import { sectionView } from '../../../shared/app/views.mjs';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { Button } from './primitives/button';
import { SavedViews } from './SavedViews';
import { Dialog, Segmented } from './ui';

export type Section = { id: string; title: string; node: ReactNode };
/** `default` opens first in Advanced; `simple` is the fixed view in Simple (else the default). */
export type SectionPreset = { id: string; label: string; show: string[]; default?: boolean; simple?: boolean };

const CUSTOM = 'custom';
const NOTHING = { address: '', ids: [] };
const PAGE_SLOT = 'page-slot';

/** Where a page's Customize button appears: put it in the page heading's actions. */
export const PageSlot = () => <span id={PAGE_SLOT} className="page-slot" />;

/** The preset that shows every section; it leads every page's list of views. */
const EVERYTHING = 'all';

export function usePageSections(page: string, sections: Section[], presets: SectionPreset[]) {
  const { pageLayouts, setPageLayout, namedViews, detail, setDetail } = usePreferences();
  const { t } = useTranslation();
  const simple = detail === 'simple';
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // Shown at this address although the view hides them; the saved view stays as it is.
  const { page: at, sub, params } = useRoute();
  const address = hashFor(at, sub, params);
  const [revealed, setRevealed] = useState<{ address: string; ids: string[] }>(NOTHING);
  // The button sits with the page's other actions, wherever the page keeps its heading.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(PAGE_SLOT)), []);
  const saved = pageLayouts[page];
  // A page opens on its marked default view, else its first. Simple always shows the page's simple view and keeps the
  // Advanced arrangement for when the person switches back.
  const fallback = (presets.find(p => p.default) ?? presets[0]).id;
  // Simple offers the page's simple views as a few tabs when it has more than one.
  const simpleViews = presets.filter(p => p.simple);
  const [simpleChoice, setSimpleChoice] = useState<string | null>(null);
  const simplePreset =
    simpleViews.find(p => p.id === simpleChoice) ?? simpleViews[0] ?? presets.find(p => p.default) ?? presets[0];
  const preset = simple ? simplePreset.id : (saved?.preset ?? fallback);
  const known = sections.map(s => s.id);
  const chosen = presets.find(p => p.id === preset);
  const named = sectionView(namedViews[page]?.find(view => `named:${view.id}` === preset)?.data);
  const order = named
    ? [...named.order.filter(id => known.includes(id)), ...known.filter(id => !named.order.includes(id))]
    : chosen
      ? chosen.show
      : [...(saved?.order ?? []).filter(id => known.includes(id)), ...known.filter(id => !saved?.order?.includes(id))];
  const hidden = named ? named.hidden : chosen ? known.filter(id => !chosen.show.includes(id)) : (saved?.hidden ?? []);
  const full = [...order, ...known.filter(id => !order.includes(id))].filter(id => known.includes(id));
  const byId = new Map(sections.map(s => [s.id, s]));
  const visible = full
    .filter(id => !hidden.includes(id) || (revealed.address === address && revealed.ids.includes(id)))
    .map(id => byId.get(id)!);
  const custom = (nextOrder: string[], nextHidden: string[]) => {
    setRevealed(NOTHING);
    setPageLayout(page, { preset: CUSTOM, order: nextOrder, hidden: nextHidden });
  };
  /** Drop `id` where `target` is: before it when moving up, after it when moving down. */
  function moveTo(id: string, target: string) {
    if (id === target) return;
    const next = full.filter(x => x !== id);
    const at = next.indexOf(target) + (full.indexOf(id) < full.indexOf(target) ? 1 : 0);
    next.splice(at, 0, id);
    custom(next, hidden);
  }
  function move(id: string, by: number) {
    const next = [...full];
    const at = next.indexOf(id);
    next.splice(at, 1);
    next.splice(Math.max(0, Math.min(next.length, at + by)), 0, id);
    custom(next, hidden);
  }
  // Everything first, then the page's presets in their fixed order, saved views, and the person's own arrangement:
  // the same order on every page, always in one dropdown so it never takes a row of its own.
  const ordered = [...presets.filter(p => p.id === EVERYTHING), ...presets.filter(p => p.id !== EVERYTHING)];
  const options = [
    ...ordered.map(p => ({ value: p.id, label: p.label })),
    ...(namedViews[page] || []).map(view => ({ value: `named:${view.id}`, label: view.name })),
    { value: CUSTOM, label: t('customize.custom') },
  ];
  // Keep the custom arrangement when trying a preset, so exploring a view never erases it.
  function choose(id: string) {
    setRevealed(NOTHING);
    setPageLayout(
      page,
      id === CUSTOM
        ? { preset: CUSTOM, order: saved?.order ?? full, hidden: saved?.hidden ?? hidden }
        : { ...saved, preset: id },
    );
  }
  const viewPicker = (offered: typeof options) => (
    <div className="page-views">
      <Segmented<string>
        label={t('shell.pageView')}
        value={chosen || named ? preset : CUSTOM}
        onChange={choose}
        collapseAfter={0}
        options={offered}
      />
      <SavedViews
        reservedNames={[...presets.map(p => p.label), t('customize.custom')]}
        scope={page}
        snapshot={{ order: full, hidden }}
        onLoad={view => choose(`named:${view.id}`)}
        onRemove={id => {
          if (preset === `named:${id}`) custom(full, hidden);
        }}
      />
    </div>
  );
  // Simple leaves some of this page out: say where it is, and open it all unless the person arranged the page before.
  const beyond =
    simple && simpleViews.length > 0 && known.some(id => !simpleViews.some(view => view.show.includes(id)));
  const more = beyond && (
    <Button
      variant="ghost"
      className="page-more"
      onClick={e => {
        const row = e.currentTarget.parentElement;
        if (!saved && presets.some(p => p.id === EVERYTHING)) choose(EVERYTHING);
        setDetail('advanced');
        // This button goes with Simple, so the focus moves to the views it opened.
        requestAnimationFrame(() =>
          [...(row?.querySelectorAll('button') ?? [])].find(button => button.offsetParent)?.focus(),
        );
      }}
    >
      {t('advanced.more')}
    </Button>
  );
  const views = simple ? (
    simpleViews.length > 1 ? (
      <div className="page-views">
        <Segmented<string>
          label={t('shell.pageView')}
          value={simplePreset.id}
          onChange={id => {
            setRevealed(NOTHING);
            setSimpleChoice(id);
          }}
          // Simple offers a few views: buttons, one tap each; more would be a dropdown.
          collapseAfter={4}
          mobileSelect={false}
          options={simpleViews.map(p => ({ value: p.id, label: p.label }))}
        />
        {more}
      </div>
    ) : null
  ) : (
    viewPicker(options.filter(o => o.value !== CUSTOM || Boolean(saved?.order) || !chosen))
  );
  const button =
    !simple &&
    slot &&
    createPortal(
      <Button variant="secondary" title={t('customize.title')} onClick={() => setOpen(true)}>
        <SlidersHorizontal size={15} />
        <span className="narrow-hide">{t('customize.button')}</span>
      </Button>,
      slot,
    );
  const dialog = !simple && open && (
    <Dialog title={t('customize.title')} onClose={() => setOpen(false)}>
      <p className="muted">{t('customize.intro')}</p>
      {/* The same control row as on the page: one centre line, set apart. */}
      {viewPicker(options)}
      <ul className="section-list" aria-label={t('customize.sections')}>
        {full.map((id, i) => (
          // Drag by the grip with a mouse; the arrows do the same for keyboard and touch.
          <li
            key={id}
            draggable
            className={`${dragging === id ? 'dragging' : ''}${over === id && dragging && dragging !== id ? (full.indexOf(dragging) < i ? ' drop-after' : ' drop-before') : ''}`}
            onDragStart={e => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', id);
              setDragging(id);
            }}
            onDragOver={e => {
              if (!dragging) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setOver(id);
            }}
            onDrop={e => {
              e.preventDefault();
              if (dragging) moveTo(dragging, id);
              setDragging(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
          >
            <span className="drag-grip" aria-hidden title={t('customize.drag')}>
              <GripVertical size={15} />
            </span>
            <label className="check">
              <input
                type="checkbox"
                checked={!hidden.includes(id)}
                onChange={e => custom(full, e.target.checked ? hidden.filter(x => x !== id) : [...hidden, id])}
              />
              <span>{byId.get(id)!.title}</span>
            </label>
            <button
              className="icon-btn"
              aria-label={t('customize.moveUp', { name: byId.get(id)!.title })}
              disabled={i === 0}
              onClick={() => move(id, -1)}
            >
              <ArrowUp size={15} />
            </button>
            <button
              className="icon-btn"
              aria-label={t('customize.moveDown', { name: byId.get(id)!.title })}
              disabled={i === full.length - 1}
              onClick={() => move(id, 1)}
            >
              <ArrowDown size={15} />
            </button>
          </li>
        ))}
      </ul>
      <div className="form-actions">
        <Button
          variant="ghost"
          onClick={() => {
            setRevealed(NOTHING);
            setPageLayout(page, { preset: fallback });
          }}
        >
          <RotateCcw size={14} /> {t('customize.reset')}
        </Button>
        <Button variant="primary" onClick={() => setOpen(false)}>
          {t('customize.done')}
        </Button>
      </div>
    </Dialog>
  );
  const empty = !visible.some(section => section.node) && (
    <div className="empty card">
      <strong>{t('customize.emptyTitle')}</strong>
      <p>{t('customize.emptyBody')}</p>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('customize.choose')}
      </Button>
    </div>
  );
  function reveal(id: string) {
    // Nothing to show in this view (a section of all accounts, on one account's page): nothing to reveal.
    if (!byId.get(id)?.node || !hidden.includes(id)) return;
    // Revealed already: the same state, so asking again changes nothing.
    setRevealed(now =>
      now.address !== address
        ? { address, ids: [id] }
        : now.ids.includes(id)
          ? now
          : { address, ids: [...now.ids, id] },
    );
  }
  // The view shown, so a page can shape what sits above its sections for that task.
  return { visible, button, dialog, views, more, empty, reveal, preset };
}
