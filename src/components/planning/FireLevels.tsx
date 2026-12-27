// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Levels of financial independence as progress bars: the target, how far along you are, and when you'd get there.
import '../../i18n/text/planning';

import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { continued } from '../../lib/model';
import { InfoTip, useBarWidth } from '../ui/ui';

type FireLevel = 'lean' | 'coast' | 'barista' | 'full';
type Level = { id: string; target: number; progress: number; age: number | null };

export function FireLevels({
  levels,
  age,
  spending,
  format,
}: {
  levels: Level[];
  age: number;
  spending: number;
  format: (n: number) => string;
}) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('planning');
  const { hidden } = usePreferences();
  // Without spending every target is zero, which would read as "already there".
  if (spending <= 0) return <p className="muted">{t('fire.enterSpending')}</p>;
  // Without part-time income Barista equals Full, so it would only repeat it.
  const full = levels.find(l => l.id === 'full');
  const shown = levels.filter(l => l.id !== 'barista' || l.target < (full?.target ?? 0));
  return (
    <div className="fire-levels">
      {shown.map(level => {
        const done = level.progress >= 1;
        const id = level.id as FireLevel;
        const label = t(`fire.levels.${id}.label`);
        return (
          <div className="fire-level" key={level.id}>
            <span>
              {label} <InfoTip label={t('fire.fireLabel', { level: label })}>{t(`fire.levels.${id}.info`)}</InfoTip>
            </span>
            <strong className={`num${done ? ' positive' : ''}`}>
              {hidden ? '••' : Math.floor(level.progress * 100)}%
            </strong>
            <span className="usual-bars" aria-hidden="true">
              {!hidden && <span style={{ width: barWidth(level.progress, 1), background: 'var(--data)' }} />}
            </span>
            <small className="muted">
              {format(level.target)},{' '}
              {continued(
                done
                  ? t('fire.alreadyThere')
                  : level.age === null
                    ? t('fire.notReached')
                    : t(level.age === age ? 'fire.reachedNow' : 'fire.reachedAt', { age: level.age }),
              )}
            </small>
          </div>
        );
      })}
    </div>
  );
}
