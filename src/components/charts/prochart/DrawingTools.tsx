// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Drawing on the chart: the tools beside it, what they say, and the line under it about what you drew.
import '../../../i18n/text/chart';

import { Eye, EyeOff, Magnet, MousePointer2, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { UndoNotice } from '../../ui/ui';
import { type Drawings, TOOLS } from './useDrawings';

/** The rail of tools, while it is open, and what drawing had to say. */
export function DrawingTools({ drawings, ready, open }: { drawings: Drawings; ready: boolean; open: boolean }) {
  const { t } = useTranslation('chart');
  return (
    <>
      {open && (
        <div className="pro-rail" role="toolbar" aria-orientation="vertical" aria-label={t('pro.tools')}>
          <button
            type="button"
            className="icon-btn"
            aria-pressed={drawings.tool === null}
            aria-label={t('pro.cursor')}
            title={t('pro.cursor')}
            onClick={drawings.stop}
          >
            <MousePointer2 size={16} />
          </button>
          {TOOLS.map(({ name: toolName, icon: Icon }) => (
            <button
              key={toolName}
              type="button"
              className="icon-btn"
              aria-pressed={drawings.tool === toolName}
              disabled={!ready}
              aria-label={t(`pro.draw.${toolName}`)}
              title={t(`pro.draw.${toolName}`)}
              onClick={() => drawings.draw(toolName)}
            >
              <Icon size={16} />
            </button>
          ))}
          <span className="pro-rule" aria-hidden />
          <button
            type="button"
            className="icon-btn"
            aria-pressed={drawings.magnet}
            aria-label={t('pro.magnet')}
            title={t('pro.magnet')}
            onClick={() => drawings.setMagnet(!drawings.magnet)}
          >
            <Magnet size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            // Only while the drawings are there to see: never on a plot still loading or that couldn't be.
            disabled={!ready || !drawings.drawn}
            aria-label={t(drawings.shown ? 'pro.hide' : 'pro.show')}
            title={t(drawings.shown ? 'pro.hide' : 'pro.show')}
            onClick={drawings.toggleShown}
          >
            {drawings.shown ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!ready || !drawings.drawn}
            aria-label={t('pro.clear')}
            title={t('pro.clear')}
            onClick={drawings.clear}
          >
            <Trash2 size={16} />
          </button>
        </div>
      )}
      {/* What setting a point by keyboard did, said as it happens. */}
      {open && (
        <p className="sr-only" role="status">
          {drawings.said}
        </p>
      )}
      {open && drawings.tooMany && !drawings.crowded && (
        <p className="form-hint" role="status">
          {t('pro.tooMany')}
        </p>
      )}
      {drawings.lost && (
        <p className="alert warning" role="status">
          {drawings.lost}
        </p>
      )}
      {drawings.crowded && (
        <p className="alert warning" role="status">
          {t('pro.crowded')}
        </p>
      )}
    </>
  );
}

export function YourDrawings({ drawings, ready }: { drawings: Drawings; ready: boolean }) {
  const { t } = useTranslation('chart');
  return (
    <>
      {/* A line you once drew reads as part of the chart: said to be yours, with the way to hide or remove it. */}
      {drawings.drawn > 0 && (
        <p className="pro-drawings muted">
          {t('pro.yours', { count: drawings.drawn })}
          <button type="button" className="text-button" disabled={!ready} onClick={drawings.toggleShown}>
            {t(drawings.shown ? 'pro.hideShort' : 'pro.showShort')}
          </button>
          <button type="button" className="text-button" disabled={!ready} onClick={drawings.clear}>
            {t('pro.clearShort')}
          </button>
        </p>
      )}
      {drawings.cleared && (
        <UndoNotice
          key={drawings.cleared.at}
          name={t('pro.yourDrawings')}
          onUndo={drawings.restore}
          onDone={drawings.forget}
        />
      )}
    </>
  );
}
