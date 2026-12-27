// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An answer drawn as simple text (paragraphs, lists, bold, tables) and charts, never as raw HTML.
import '../../i18n/text/assistant';

import { isValidElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { usePreferences } from '../../app/preferences';
import { Donut } from '../../components/charts/charts';
import { LinesChart } from '../../components/charts/LinesChart';
import { Stat } from '../../components/ui/ui';
import { chartPartial, isCurrency, parseAnswerChart, parseAnswerFigure } from '../../lib/answerChart.mjs';

/** A cell that reads as a figure (an amount, a percentage, a count), so it is right-aligned. */
const NUMERIC = /^[-+−(]?\s?(?:[€$£¥]|[A-Z]{3}\s)?\s?\d[\d\s,.']*(?:\s?(?:[€$£¥]|[A-Z]{3}|%|pp|x|×))?\)?$/;
const numeric = (cell: string) => NUMERIC.test(cell.trim()) || cell.trim() === '—';

/** Inline **bold** inside a line of text. */
function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
    );
}

const SERIES_COLORS = ['var(--data)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];

/** A chart from a ```chart block, drawn with Olvos's charts; one it can't draw honestly stays as its text. */
function AnswerChartBlock({ source, done }: { source: string; done: boolean }) {
  const { t } = useTranslation('assistant');
  const { format } = usePreferences();
  if (!done) return <p className="muted">{t('drawing')}</p>;
  const chart = parseAnswerChart(source);
  // A chart that can't be drawn honestly says so in plain words; what the model wrote stays one tap away.
  if (!chart) {
    return (
      <details className="answer-chart-failed">
        <summary>{t('chartFailed')}</summary>
        <pre className="answer-code">{source}</pre>
      </details>
    );
  }
  const figure = (n: number) =>
    isCurrency(chart.unit)
      ? format(n, chart.unit, { compact: true })
      : `${n.toLocaleString(appLocale())}${chart.unit ? ` ${chart.unit}` : ''}`;
  return (
    <figure className="answer-chart">
      {chart.title && <figcaption>{chart.title}</figcaption>}
      {chartPartial(chart) && <p className="muted answer-chart-partial">{t('chartPartial')}</p>}
      {chart.type === 'line' ? (
        <LinesChart
          // One key for every answer's line chart: an answer's own words never name a kept setting.
          styleKey="assistant-answer"
          floor={null}
          labels={chart.labels}
          format={figure}
          series={chart.series.map((s, i) => ({
            key: `s${i}`,
            label: s.name || chart.title,
            color: SERIES_COLORS[i],
            values: s.values,
          }))}
        />
      ) : (
        <Donut
          styleKey="assistant-answer"
          vertical
          initialStyle="bars"
          label={chart.title || chart.series[0].name}
          centerLabel={chart.series[0].name || chart.title}
          format={figure}
          slices={chart.labels.flatMap((label, i) => {
            const value = chart.series[0].values[i];
            return value === null ? [] : [{ label, value }];
          })}
        />
      )}
    </figure>
  );
}

type FigureRow = { figures: string[] };
const isFigureRow = (block: unknown): block is FigureRow =>
  typeof block === 'object' && block !== null && !isValidElement(block) && 'figures' in block;

type AnswerFigure = NonNullable<ReturnType<typeof parseAnswerFigure>>;

/** A headline figure's parts in words, formatted as the page formats amounts: shown in its tile and read aloud. */
export function useFigureWords() {
  const { t } = useTranslation('assistant');
  const { format } = usePreferences();
  const amount = (figure: AnswerFigure, n: number, sign = false) =>
    isCurrency(figure.unit)
      ? format(n, figure.unit, { sign })
      : `${sign && n > 0 ? '+' : ''}${n.toLocaleString(appLocale())}${figure.unit ? ` ${figure.unit}` : ''}`;
  const change = (figure: AnswerFigure) =>
    figure.change
      ? figure.change.vs
        ? t('figureSince', { change: amount(figure, figure.change.value, true), vs: figure.change.vs })
        : amount(figure, figure.change.value, true)
      : null;
  /** All of it as sentences, for reading aloud: what it leaves out included. */
  const spoken = (figure: AnswerFigure) =>
    [`${figure.label}: ${amount(figure, figure.value)}`, figure.period, change(figure), figure.note]
      .filter(Boolean)
      .map(part => `${String(part).replace(/[.\s]+$/, '')}.`)
      .join(' ');
  return { amount, change, spoken };
}

/** A headline figure from a ```figure block, as the app's own figure; one it can't show stays as its text. */
function AnswerFigureBlock({ source }: { source: string }) {
  const { t } = useTranslation('assistant');
  const words = useFigureWords();
  const figure = parseAnswerFigure(source);
  if (!figure) {
    return (
      <details className="answer-chart-failed">
        <summary>{t('figureFailed')}</summary>
        <pre className="answer-code">{source}</pre>
      </details>
    );
  }
  const { change } = figure;
  return (
    <Stat
      label={figure.label}
      value={words.amount(figure, figure.value)}
      hint={[figure.period, figure.note].filter(Boolean).join('. ') || undefined}
      trend={
        change
          ? {
              text: words.change(figure) ?? '',
              direction: change.value > 0 ? 'up' : change.value < 0 ? 'down' : 'flat',
            }
          : null
      }
    />
  );
}

/**
 * A model's answer as paragraphs, lists, headings, pipe tables and charts; anything else stays plain text. A
 * `stopped` answer never gets the rest of a block cut short, so that block is left out rather than waited for.
 */
export function Answer({ text, stopped = false }: { text: string; stopped?: boolean }) {
  // Headline figures one after another share a row, kept as their sources until drawn.
  const blocks: (ReactNode | FigureRow)[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    // A fenced block: a chart when marked so, else shown as it is. While an answer is still arriving, a block
    // without its closing fence is not drawn yet.
    if (/^\s*```/.test(line)) {
      const kind = line.trim().slice(3).trim().toLowerCase();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
      const done = i < lines.length;
      i++;
      // Suggested next questions are shown as buttons under the answer, not inside it.
      if (kind === 'followups' || (stopped && !done)) continue;
      if (kind === 'figure') {
        if (!done) continue;
        const last = blocks.at(-1);
        if (isFigureRow(last)) last.figures.push(body.join('\n'));
        else blocks.push({ figures: [body.join('\n')] });
        continue;
      }
      blocks.push(
        kind === 'chart' ? (
          <AnswerChartBlock key={blocks.length} source={body.join('\n')} done={done} />
        ) : (
          <pre className="answer-code" key={blocks.length}>
            {body.join('\n')}
          </pre>
        ),
      );
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) {
          rows.push(
            lines[i]
              .trim()
              .slice(1, -1)
              .split('|')
              .map(c => c.trim()),
          );
        }
        i++;
      }
      const [head, ...body] = rows;
      // A column of figures is right-aligned, heading included; a column with any words stays left.
      const figures = (head ?? []).map(
        (_, j) => body.length > 0 && body.every(r => r[j] === undefined || r[j] === '' || numeric(r[j])),
      );
      const align = (j: number) => (figures[j] ? 'num right' : undefined);
      // On a narrow screen a table of three or more columns reads as one card per row, each figure under its
      // column's name (the roles keep it a table for a screen reader once the layout changes).
      const stacks = (head?.length ?? 0) >= 3;
      const label = (j: number) => (head?.[j] ?? '').replace(/[*`_]/g, '');
      blocks.push(
        <div className="table-wrap" key={blocks.length}>
          <table className={stacks ? 'answer-table stacks' : 'answer-table'} role="table">
            <thead>
              <tr role="row">
                {head?.map((c, j) => (
                  <th key={j} scope="col" role="columnheader" className={figures[j] ? 'right' : undefined}>
                    {inline(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k} role="row">
                  {r.map((c, j) => (
                    <td key={j} role="cell" className={align(j)} data-label={stacks && j > 0 ? label(j) : undefined}>
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*] /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*] /, ''));
      blocks.push(
        <ul key={blocks.length}>
          {items.map((item, k) => (
            <li key={k}>{inline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    const numbered = line.match(/^\s*(\d{1,3})[.)] /);
    if (numbered) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d{1,3}[.)] /.test(lines[i])) {
        items.push(lines[i++].replace(/^\s*\d{1,3}[.)] /, ''));
      }
      blocks.push(
        <ol key={blocks.length} start={Number(numbered[1])}>
          {items.map((item, k) => (
            <li key={k}>{inline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    if (heading) {
      blocks.push(<h3 key={blocks.length}>{inline(heading[1])}</h3>);
      i++;
      continue;
    }
    // A line no other block takes (a table row still being written, "#tag") is a paragraph of its own; without
    // this the loop would never move on.
    const paragraph: string[] = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !/^\s*([-*] |\d{1,3}[.)] |\||#|```)/.test(lines[i])) {
      paragraph.push(lines[i++]);
    }
    blocks.push(<p key={blocks.length}>{inline(paragraph.join(' '))}</p>);
  }
  return (
    <div className="answer">
      {blocks.map((block, i) =>
        isFigureRow(block) ? (
          <div className="stats answer-figures" key={i}>
            {block.figures.map((source, k) => (
              <AnswerFigureBlock key={k} source={source} />
            ))}
          </div>
        ) : (
          block
        ),
      )}
    </div>
  );
}
