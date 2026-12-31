// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The overview's customisable widget grid (order and width are saved per browser).
import '../../i18n/text/overview';

import * as Popover from '@radix-ui/react-popover';
import { ArrowDown, ArrowUp, Check, GripVertical, Plus, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import GridLayout, { type Layout, verticalCompactor } from 'react-grid-layout';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useBudgets } from '../../components/cashflow/Budgets';
import { useGoals } from '../../components/planning/Goals';
import { Button } from '../../components/ui/primitives/button';
import { SavedViews } from '../../components/ui/SavedViews';
import { SelectField } from '../../components/ui/SelectField';
import { isReading, Steady, watchReading } from '../../components/ui/Steady';
import { Segmented } from '../../components/ui/ui';
import type overviewText from '../../i18n/en/overview.json';
import { dialogStep } from '../../lib/dialogsteps';
import { readsRtl } from '../../lib/direction.mjs';
import { scrollMotion } from '../../lib/motion';
import {
  addWidget,
  DEFAULT_PRESET,
  hasCustomLayout,
  loadHeights,
  loadLayout,
  loadPreset,
  moveWidget,
  normalizeLayout,
  packLayout,
  presetLayout,
  PRESETS,
  readingOrder,
  saveHeights,
  saveLayout,
  savePreset,
  SIMPLE_PRESET,
  VIEW_SLOT,
} from './layout.mjs';
import { type WidgetDefinition, WidgetIcon, type WidgetId, WIDGETS } from './widgets';

type Item = { i: string; x: number; y: number; w: number; h: number; o?: Record<string, string> };

// The last grid width, so a return visit lays out in its final place on the first frame instead of animating from
// a guess. Kept for the session only.
let lastWidth = 0;
// Measured widget heights, kept in this browser so a reload paints without a jump; a different width corrects itself
// after the first paint.
const lastHeights: Record<string, number> = loadHeights();
let saveTimer = 0;
function rememberHeights() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveHeights(lastHeights), 500);
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(lastWidth);
  // Measured before the first paint, so even a first visit never draws at width 0.
  useLayoutEffect(() => {
    if (!ref.current) return;
    const now = Math.floor(ref.current.getBoundingClientRect().width);
    if (now) setWidth((lastWidth = now));
    const observer = new ResizeObserver(([entry]) => setWidth((lastWidth = Math.floor(entry.contentRect.width))));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// Widgets are as tall as their content: 1px grid rows and each widget's measured height. Only order and width are
// chosen.
const GAP = 16;

/** The grid counts columns from the left, so in a right-to-left language each card is placed from the other side. */
const turned = <T extends { x: number; w: number }>(item: T): T =>
  readsRtl() ? { ...item, x: 12 - item.x - item.w } : item;

function useHeights() {
  const [heights, setHeights] = useState<Record<string, number>>(() => ({ ...lastHeights }));
  const observer = useRef<ResizeObserver | null>(null);
  const nodes = useRef(new Map<string, { node: HTMLElement; stop: () => void }>());
  const note = (targets: Element[]) =>
    setHeights(prev => {
      const next = { ...prev };
      for (const target of targets) {
        const id = (target as HTMLElement).dataset.measure!;
        const h = Math.ceil(target.getBoundingClientRect().height);
        // A card still being read isn't its height yet: the last one is held, and only a finished one is kept.
        const reading = isReading(target);
        if (!h || (reading && h <= (lastHeights[id] ?? 0))) continue;
        next[id] = h;
        if (!reading && lastHeights[id] !== h) {
          lastHeights[id] = h;
          rememberHeights();
        }
      }
      return Object.keys(next).some(id => next[id] !== prev[id]) ? next : prev;
    });
  useEffect(() => {
    observer.current = new ResizeObserver(entries => note(entries.map(entry => entry.target)));
    for (const { node } of nodes.current.values()) observer.current.observe(node);
    return () => observer.current?.disconnect();
  }, []);
  // A card's own height before the first paint, not a guess that is corrected after it.
  useLayoutEffect(() => {
    const unmeasured = [...nodes.current].filter(([id]) => heights[id] === undefined).map(([, { node }]) => node);
    if (unmeasured.length) note(unmeasured);
  });
  const measure = (id: string) => (node: HTMLElement | null) => {
    const old = nodes.current.get(id);
    if (old?.node === node) return;
    if (old) {
      observer.current?.unobserve(old.node);
      old.stop();
    }
    if (node) {
      nodes.current.set(id, { node, stop: watchReading(node, () => note([node])) });
      observer.current?.observe(node);
    } else {
      nodes.current.delete(id);
    }
  };
  return [heights, measure] as const;
}

/** Without its neighbour a card takes the row, or the next card moves up beside it, so no half row stays empty. */
function closeGaps(items: Item[]) {
  if (items.some(item => item.i === 'budgets')) return items;
  const change = items.find(item => item.i === 'change');
  if (!change) return items;
  const goals = items.some(item => item.i === 'goals');
  return items.map(item =>
    item.i === 'goals'
      ? { ...item, x: change.w, y: change.y, w: 12 - change.w }
      : item.i === 'change' && !goals
        ? { ...item, w: 12 }
        : item,
  );
}

/** The arrangement presets, named in the overview language file (presets). */
type PresetId = keyof (typeof overviewText)['presets'];

/**
 * Customize switches on dragging, resizing, removing and adding; narrow screens use one column. Simple shows the
 * fixed simple layout with no picker, leaving the saved Advanced arrangement untouched.
 */
export function Dashboard({ editing, onDone }: { editing: boolean; onDone: () => void }) {
  const { t: text } = useTranslation('overview');
  const title = (id: WidgetId) => text(`widgets.${id}`);
  const presetName = (id: string) => text(`presets.${id as PresetId}`);
  const { namedViews, detail, hiddenPages } = usePreferences();
  const { navigate } = useRoute();
  const simple = detail === 'simple';
  // Widgets of a page switched off in Settings are left out; the saved arrangement keeps them for when it returns.
  const widgets = WIDGETS.filter(w => !w.page || !hiddenPages.includes(w.page));
  const savedViews = namedViews.overview || [];
  function resolveView(id: string) {
    const saved = savedViews.find(view => `named:${view.id}` === id);
    return saved
      ? normalizeLayout(saved.data, WIDGETS)
      : id === 'custom'
        ? loadLayout(WIDGETS)
        : presetLayout(id.startsWith('named:') ? DEFAULT_PRESET : id, widgets);
  }
  const [preset, setPreset] = useState<string>(() => loadPreset());
  const [layout, setLayout] = useState<Item[]>(() => resolveView(loadPreset()));
  const [draft, setDraft] = useState<Item[] | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  const [heights, measure] = useHeights();
  // The short default gives budgets and goals a card only once there are some: an empty card asking to set one up is a
  // chore, so the two share one quiet line at the foot.
  const { goals, failed: goalsFailed } = useGoals();
  const { data: budgets, failed: budgetsFailed } = useBudgets();
  const shortView = simple || (preset === DEFAULT_PRESET && !editing);
  const offered = (id: string) => widgets.some(w => w.id === id);
  const unset = {
    budgets: shortView && offered('budgets') && budgets?.items.length === 0 && !budgets.unrated,
    goals: shortView && offered('goals') && goals?.length === 0,
  };
  // Until they are read, only a card that stood here last time does, so none appears and goes again.
  const absent = {
    budgets: unset.budgets || (shortView && !budgets && !budgetsFailed && !lastHeights.budgets),
    goals: unset.goals || (shortView && !goals && !goalsFailed && !lastHeights.goals),
  };
  useEffect(() => {
    for (const id of ['budgets', 'goals'] as const) {
      if (!unset[id] || !lastHeights[id]) continue;
      delete lastHeights[id];
      rememberHeights();
    }
  }, [unset.budgets, unset.goals]); // eslint-disable-line react-hooks/exhaustive-deps
  const known: Item[] = (simple ? presetLayout(SIMPLE_PRESET, widgets) : (draft ?? layout)).filter(
    item => offered(item.i) && !absent[item.i as keyof typeof absent],
  );
  const current = shortView ? closeGaps(known) : known;
  // The view picker sits in the page heading, with Customize, so the page has one control row.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(VIEW_SLOT)), []);

  // Only what the person did in Customize makes an arrangement of their own; the grid's own reports never do.
  const changed = useRef(false);
  useEffect(() => {
    changed.current = false;
    setDraft(editing ? layout : null);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  // Customize is pressed at the top while the widgets are further down: bring the (sticky) bar into view.
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editing) return;
    bar.current?.scrollIntoView({ block: 'start', behavior: scrollMotion() });
  }, [editing]);

  const byId = new Map<string, WidgetDefinition>(widgets.map(w => [w.id, w]));
  const hidden = widgets.filter(w => !current.some(item => item.i === w.id));
  // Below 900 px of content (a portrait tablet), two columns squeeze names and figures: use one.
  const narrow = width > 0 && width < 900;
  const order = readingOrder(current);
  // A card added on one column lands at its foot, out of sight: it is brought into view.
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    if (!added) return;
    document.querySelector(`[data-widget="${added}"]`)?.scrollIntoView({ block: 'center', behavior: scrollMotion() });
    setAdded(null);
  }, [added]);

  function done() {
    if (draft && changed.current) {
      setLayout(draft);
      saveLayout(draft);
      setPreset('custom');
      savePreset('custom');
    }
    onDone();
  }
  function cancel() {
    setDraft(null);
    onDone();
  }
  // Back (a phone's back gesture above all) ends Customize as Done does and keeps the page, as it closes a dialog.
  const finish = useRef(done);
  finish.current = done;
  useEffect(() => (editing ? dialogStep(() => finish.current()) : undefined), [editing]);
  function choose(id: string) {
    setPreset(id);
    savePreset(id);
    setLayout(resolveView(id));
  }
  // Everything first, then the presets in their fixed order, then saved views: the same order on every page.
  const views = [
    { value: 'all', label: text('edit.everything') },
    ...PRESETS.map(p => ({ value: p.id, label: presetName(p.id) })),
    ...savedViews.map(view => ({ value: `named:${view.id}`, label: view.name })),
    ...(hasCustomLayout() ? [{ value: 'custom', label: text('edit.custom') }] : []),
  ];
  // Changes what is shown; the cards of a switched-off page keep their places in the arrangement.
  function edit(change: (shown: Item[]) => Item[]) {
    changed.current = true;
    setDraft(d => {
      const all = d ?? layout;
      return [...change(all.filter(item => offered(item.i))), ...all.filter(item => !offered(item.i))];
    });
  }
  const remove = (id: string) => edit(shown => shown.filter(item => item.i !== id));
  const setOption = (id: string, key: string, value: string) =>
    edit(shown => shown.map(item => (item.i === id ? { ...item, o: { ...item.o, [key]: value } } : item)));
  const optionsOf = (id: string) => {
    const definition = byId.get(id);
    const saved = current.find(item => item.i === id)?.o ?? {};
    return Object.fromEntries((definition?.options ?? []).map(o => [o.key, saved[o.key] ?? o.default]));
  };

  function widget(id: string) {
    const definition = byId.get(id);
    if (!definition) return null;
    const Component = definition.component;
    return (
      <section
        // Only a widget just added in Customize rises in; the rest are already in place.
        className={`card widget${editing && !layout.some(item => item.i === id) ? ' widget-new' : ''}`}
        data-widget={id}
        key={id}
        data-measure={id}
        ref={measure(id)}
      >
        {editing && (
          <div className="widget-chrome drag-handle">
            {/* One column has nothing to drag. On a wide screen dragging is one way: every card also moves a place up
                or down in reading order by its buttons, for keyboards, switches and anyone who can't drag. */}
            {narrow ? null : <GripVertical size={14} />}
            <span className="grow">{title(definition.id)}</span>
            <button
              className="icon-btn"
              aria-label={text('edit.moveUp', { name: title(definition.id) })}
              disabled={order.indexOf(id) === 0}
              onClick={() => edit(shown => moveWidget(shown, id, -1))}
            >
              <ArrowUp size={15} />
            </button>
            <button
              className="icon-btn"
              aria-label={text('edit.moveDown', { name: title(definition.id) })}
              disabled={order.indexOf(id) === order.length - 1}
              onClick={() => edit(shown => moveWidget(shown, id, 1))}
            >
              <ArrowDown size={15} />
            </button>
            {definition.options?.length ? (
              <Popover.Root>
                <Popover.Trigger
                  className="icon-btn widget-chrome-btn"
                  aria-label={text('edit.optionsFor', { name: title(definition.id) })}
                  onMouseDown={e => e.stopPropagation()}
                >
                  <SlidersHorizontal size={14} />
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    aria-label={text('edit.optionsFor', { name: title(definition.id) })}
                    className="category-pop"
                    side="bottom"
                    align="end"
                    sideOffset={6}
                    collisionPadding={12}
                  >
                    <strong>{title(definition.id)}</strong>
                    {definition.options.map(option => (
                      <label key={option.key} className="option-row">
                        {text(`options.${option.key}`)}
                        <SelectField
                          label={text(`options.${option.key}`)}
                          value={optionsOf(id)[option.key]}
                          onChange={v => setOption(id, option.key, v)}
                          options={option.choices.map(choice => ({
                            value: choice,
                            label: option.key === 'months' ? text('options.last', { count: Number(choice) }) : choice,
                          }))}
                        />
                      </label>
                    ))}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            ) : null}
            <button
              className="icon-btn widget-chrome-btn"
              aria-label={text('edit.remove', { name: title(definition.id) })}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => remove(id)}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="widget-body">
          <WidgetIcon.Provider value={definition.icon}>
            <Component options={optionsOf(id)} />
          </WidgetIcon.Provider>
        </div>
      </section>
    );
  }

  const drawn = Object.fromEntries(Object.entries(heights).map(([id, h]) => [id, h + GAP]));
  const placed = (
    preset === 'all' && !editing && !simple
      ? // Everything has no hand-made arrangement: cards go where the columns are shortest, by their real heights.
        packLayout(current, Object.fromEntries(current.map(item => [item.i, (heights[item.i] ?? 240) + GAP])))
      : current
  ).map(item => ({ ...item, h: (heights[item.i] ?? 240) + GAP, minW: 3, isResizable: editing }));

  return (
    <div ref={ref} className={editing ? 'dashboard editing' : 'dashboard'}>
      {!editing &&
        !simple &&
        slot &&
        createPortal(
          <div className="page-views">
            {narrow ? (
              <div className="view-choice named-view-choice">
                <SelectField
                  label={text('edit.view')}
                  value={views.some(view => view.value === preset) ? preset : DEFAULT_PRESET}
                  onChange={choose}
                  options={views}
                />
              </div>
            ) : (
              <div className="view-choice named-view-choice">
                <Segmented<string>
                  label={text('edit.view')}
                  value={views.some(view => view.value === preset) ? preset : DEFAULT_PRESET}
                  onChange={choose}
                  options={views}
                  collapseAfter={0}
                />
              </div>
            )}
            <SavedViews
              reservedNames={[...PRESETS.map(p => presetName(p.id)), text('edit.everything'), text('edit.custom')]}
              scope="overview"
              snapshot={layout}
              onLoad={view => {
                const id = `named:${view.id}`;
                setLayout(normalizeLayout(view.data, WIDGETS));
                setPreset(id);
                savePreset(id);
              }}
              onRemove={id => {
                if (preset === `named:${id}`) {
                  saveLayout(layout);
                  setPreset('custom');
                  savePreset('custom');
                }
              }}
            />
          </div>,
          slot,
        )}
      {editing && (
        <div ref={bar} className="dash-edit-bar" role="toolbar" aria-label={text('edit.toolbar')}>
          <div className="dash-edit-head">
            <span className="grow">{narrow ? text('edit.narrowHint') : text('edit.hint')}</span>
            <Button variant="ghost" onClick={() => edit(() => presetLayout(DEFAULT_PRESET, widgets))}>
              <RotateCcw size={14} />
              {text('edit.reset')}
            </Button>
            <Button variant="ghost" onClick={cancel}>
              {text('edit.cancel')}
            </Button>
            <Button variant="primary" onClick={done}>
              <Check size={15} />
              {text('edit.done')}
            </Button>
          </div>
          {/* One sideways-scrolling row, so the sticky bar stays short. */}
          {hidden.length > 0 && (
            <div className="dash-edit-add">
              {hidden.map(w => (
                <Button
                  variant="secondary"
                  key={w.id}
                  onClick={() => {
                    edit(shown => addWidget(shown, w, drawn));
                    if (narrow) setAdded(w.id);
                  }}
                >
                  <Plus size={14} />
                  {title(w.id)}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {narrow ? (
        <div className="stack">
          {readingOrder(current).map(id => (
            <Steady key={id} id={`overview-${id}`}>
              {widget(id)}
            </Steady>
          ))}
        </div>
      ) : width > 0 ? (
        <GridLayout
          width={width}
          gridConfig={{ cols: 12, rowHeight: 1, margin: [GAP, 0], containerPadding: [0, 0] }}
          layout={placed.map(turned)}
          dragConfig={{ enabled: editing, handle: '.drag-handle', cancel: 'button' }}
          resizeConfig={{ enabled: editing, handles: [readsRtl() ? 'w' : 'e'] }}
          compactor={verticalCompactor}
          onDragStop={() => void (changed.current = true)}
          onResizeStop={() => void (changed.current = true)}
          onLayoutChange={(next: Layout) =>
            editing &&
            // The grid's report can predate a widget just added, so it never removes one: only Remove does.
            setDraft(d => {
              const placed = new Map([...next].map(turned).map(({ i, x, y, w, h }) => [i, { x, y, w, h }]));
              return (d ?? layout).map(item => ({ ...item, ...placed.get(item.i) }));
            })
          }
        >
          {placed.map(item => (
            <div key={item.i}>{widget(item.i)}</div>
          ))}
        </GridLayout>
      ) : null}
      {(unset.budgets || unset.goals) && (
        <div className="setup-line">
          <span className="grow">
            {text(unset.budgets && unset.goals ? 'setup.both' : unset.budgets ? 'setup.budgets' : 'setup.goals')}
          </span>
          {unset.budgets && (
            <button
              type="button"
              className="text-button"
              onClick={() => navigate('cash-flow', '', { section: 'budgets' })}
            >
              {text('budgets.set')}
            </button>
          )}
          {unset.goals && (
            <button type="button" className="text-button" onClick={() => navigate('planning', 'goal')}>
              {text('goals.add')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
