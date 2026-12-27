// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The chart's choices. A desk has the room for every one in a row; a phone keeps them under one button, so the plot
// comes first. In full screen the row stays: there is room, and nothing opens outside the frame.
import '../../../i18n/text/chart';

import * as Popover from '@radix-ui/react-popover';
import { Camera, LineChart, Maximize2, Minimize2, PencilRuler, ScanLine, SlidersHorizontal } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { Every } from '../../../lib/chartBars.mjs';
import { Segmented } from '../../ui/ui';
import { type CandleLook, TYPES } from './library';
import { StudyList } from './StudyList';
import type { Bars } from './useBars';
import type { useFullScreen } from './useFullScreen';
import type { Menus } from './useMenus';
import type { Studies } from './useStudies';

export function Toolbar({
  frame,
  ready,
  history: { everyBar, hasVolume, daily, offered, every, setEvery },
  look,
  onLook,
  log,
  onLog,
  tools,
  onTools,
  studies,
  menus,
  screen,
  onFit,
  onPicture,
}: {
  /** The chart's whole frame: what full screen shows. */
  frame: RefObject<HTMLDivElement | null>;
  ready: boolean;
  history: Bars;
  look: CandleLook;
  onLook: (look: string) => void;
  log: boolean;
  onLog: (log: boolean) => void;
  /** Whether the drawing tools are open. */
  tools: boolean;
  onTools: (open: boolean) => void;
  studies: Studies;
  menus: Menus;
  screen: ReturnType<typeof useFullScreen>;
  onFit: () => void;
  onPicture: () => void;
}) {
  const { t } = useTranslation('chart');
  const { full } = screen;
  const fullButton = useRef<HTMLButtonElement>(null);
  const kitTrigger = useRef<HTMLButtonElement>(null);
  const popTrigger = useRef<HTMLButtonElement>(null);
  // Into full screen the exit is the next control; out of it on a phone, back to Chart tools, where it was asked.
  const wasFull = useRef(full);
  useEffect(() => {
    if (wasFull.current === full) return;
    wasFull.current = full;
    const back = kitTrigger.current && kitTrigger.current.getClientRects().length ? kitTrigger.current : null;
    (full ? fullButton.current : (back ?? fullButton.current))?.focus();
  }, [full]);
  // A renewed answer can take a choice away (no candles without every bar's range): the focus it had goes to the first
  // control left, not to the page.
  const toolbar = useRef<HTMLDivElement>(null);
  const focusedTool = useRef<HTMLElement | null>(null);
  // One taken from the indicators (no volume) goes to an indicator left there, else to the button that opens them.
  const inIndicators = useRef(false);
  const choices = `${everyBar}:${daily}:${offered.join()}:${hasVolume}`;
  useLayoutEffect(() => {
    const gone = focusedTool.current && !focusedTool.current.isConnected;
    if (!gone || (document.activeElement && document.activeElement !== document.body)) return;
    focusedTool.current = null;
    // The menus open on the page's top layer, outside the row: they are looked for there.
    const visible = (selector: string, within: ParentNode | null = toolbar.current) =>
      [...(within?.querySelectorAll<HTMLElement>(selector) ?? [])].find(el => el.getClientRects().length);
    (inIndicators.current
      ? (visible('.pro-pop button:not(:disabled)', document) ?? visible('.pro-trigger'))
      : visible('button:not(:disabled)')
    )?.focus();
  }, [choices]);

  const active = studies.drawn.length;
  /** A choice in the row, or titled inside the phone's menu. */
  const part = (title: string, choice: ReactNode, titled: boolean) =>
    titled ? (
      <div className="pro-kit-part">
        <h3>{title}</h3>
        {choice}
      </div>
    ) : (
      choice
    );
  /** The chart type and the bar length, each only where the history allows it. */
  const looks = (titled = false) => (
    <>
      {everyBar &&
        part(
          t('price.look'),
          <Segmented<CandleLook>
            label={t('price.look')}
            value={look}
            onChange={onLook}
            options={TYPES.map(value => ({ value, label: t(`pro.types.${value}`) }))}
          />,
          titled,
        )}
      {daily &&
        offered.length > 1 &&
        part(
          t('pro.every'),
          <Segmented<Every>
            label={t('pro.every')}
            value={every}
            onChange={setEvery}
            options={offered.map(value => ({ value, label: t(`pro.everyOf.${value}`) }))}
          />,
          titled,
        )}
    </>
  );
  const logSwitch = (
    <button type="button" className="chip pro-switch" aria-pressed={log} onClick={() => onLog(!log)}>
      {t('price.log')}
    </button>
  );
  const toolsSwitch = (fromKit = false) => (
    <button
      type="button"
      className="chip pro-switch"
      aria-pressed={tools}
      onClick={() => {
        onTools(!tools);
        // From the menu, the rail it opens is what comes next: the menu makes way for it.
        if (fromKit) menus.setKit(false);
      }}
    >
      <PencilRuler size={14} aria-hidden /> {t('pro.tools')}
    </button>
  );
  const fitFromKit = () => {
    menus.setKit(false);
    onFit();
  };
  // Focus after a menu closes: its own button while shown, else the full-screen exit, else the button shown now. Read
  // from the page, as full screen may have begun since this render.
  const home = (own: HTMLElement | null) =>
    [
      own,
      frame.current && document.fullscreenElement === frame.current ? fullButton.current : null,
      kitTrigger.current,
      popTrigger.current,
    ]
      .find(el => el && el.getClientRects().length)
      ?.focus();
  // In full screen a menu opens inside the frame, the only part of the page then shown; else above the page's bars.
  const layer = full ? frame.current : undefined;
  return (
    <div
      className="price-chart-tools"
      ref={toolbar}
      onFocus={event => {
        focusedTool.current = event.target as HTMLElement;
        inIndicators.current = Boolean((event.target as HTMLElement).closest('.pro-pop'));
      }}
    >
      <span className="pro-wide">
        {looks()}
        <Popover.Root open={menus.indicators} onOpenChange={menus.setIndicators}>
          <Popover.Trigger className="chip pro-trigger" ref={popTrigger}>
            <LineChart size={14} aria-hidden /> {t('pro.indicators')}
            {active > 0 && <b>{active}</b>}
          </Popover.Trigger>
          <Popover.Portal container={layer}>
            <Popover.Content
              className="pro-pop"
              aria-label={t('pro.indicators')}
              onCloseAutoFocus={event => {
                event.preventDefault();
                home(popTrigger.current);
              }}
              align="start"
              sideOffset={6}
              collisionPadding={12}
            >
              <StudyList studies={studies} />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {logSwitch}
        <span className="grow" />
        {toolsSwitch()}
        <button
          type="button"
          className="icon-btn"
          disabled={!ready}
          aria-label={t('price.fit')}
          title={t('price.fit')}
          onClick={onFit}
        >
          <ScanLine size={16} />
        </button>
        <button
          type="button"
          className="icon-btn pro-picture"
          disabled={!ready}
          aria-label={t('pro.picture')}
          title={t('pro.picture')}
          onClick={onPicture}
        >
          <Camera size={16} />
        </button>
        {screen.can && (
          <button
            type="button"
            className="icon-btn"
            ref={fullButton}
            aria-label={t(full ? 'price.exitFull' : 'price.full')}
            title={t(full ? 'price.exitFull' : 'price.full')}
            onClick={screen.toggle}
          >
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        )}
      </span>
      <span className="pro-narrow">
        <Popover.Root open={menus.kit} onOpenChange={menus.setKit}>
          <Popover.Trigger className="chip pro-trigger" ref={kitTrigger}>
            <SlidersHorizontal size={14} aria-hidden /> {t('pro.kit')}
            {active > 0 && <b>{active}</b>}
          </Popover.Trigger>
          <Popover.Portal container={layer}>
            <Popover.Content
              className="pro-pop pro-kit"
              aria-label={t('pro.kit')}
              onCloseAutoFocus={event => {
                event.preventDefault();
                home(kitTrigger.current);
              }}
              align="start"
              sideOffset={6}
              collisionPadding={12}
            >
              {looks(true)}
              <div className="pro-kit-row">
                {logSwitch}
                {toolsSwitch(true)}
                <button type="button" className="chip pro-switch" disabled={!ready} onClick={fitFromKit}>
                  <ScanLine size={14} aria-hidden /> {t('price.fit')}
                </button>
                {screen.can && (
                  <button type="button" className="chip pro-switch" onClick={screen.toggle}>
                    <Maximize2 size={14} aria-hidden /> {t('price.full')}
                  </button>
                )}
              </div>
              {screen.failed && (
                <p className="form-hint" role="status">
                  {t('pro.fullFailed')}
                </p>
              )}
              <StudyList studies={studies} />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </span>
    </div>
  );
}
