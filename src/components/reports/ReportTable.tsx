// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The custom report: what to show, by what and over what, saved under a name or exported.
import '../../i18n/text/reports';

import { Download, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import {
  deleteReport,
  getHouseholdView,
  getReport,
  getSavedReports,
  onHouseholdView,
  peek,
  type ReadFailure,
  readFailure,
  type ReportChoice,
  type ReportResult,
  type SavedReport,
  saveFile,
  saveReport,
} from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { colorFor } from '../../lib/model';
import { exportState, reportCsv, reportFileName, type ReportRequest } from '../../lib/reportExport.mjs';
import { ScrollTable } from '../ui/ScrollTable';
import { SelectField } from '../ui/SelectField';
import { Card, Empty, PendingNote, ReadFailed, UndoNotice, useBarWidth } from '../ui/ui';
import { LeftOut } from './ReportNotes';

const SHOW = ['spending', 'income', 'net'] as const;
const BY = ['category', 'merchant', 'account', 'tag'] as const;
const OVER = ['total', 'month', 'quarter', 'year'] as const;

type Answer = { request: ReportRequest; result: ReportResult };

export function TableReport() {
  const barWidth = useBarWidth();
  const { t } = useTranslation('reports');
  const { period, workspace } = useData();
  const { currency, format } = usePreferences();
  const view = useSyncExternalStore(onHouseholdView, getHouseholdView);
  const [choice, setChoice] = useState<ReportChoice>({ show: 'spending', by: 'category', over: 'total' });
  const [saved, setSaved] = useState<SavedReport[]>([]);
  const [deleted, setDeleted] = useState<(SavedReport & { at: number }) | null>(null);
  const [error, setError] = useState('');
  // Each answer carries the request that produced it: the file's name comes from there, and Export waits
  // for the answer to the controls on screen.
  const shown: ReportRequest = { ...choice, from: period.start, to: period.end, currency, view };
  const query = { ...choice, from: period.start, to: period.end, currency };
  const read = useRead<Answer>(
    () => getReport(query).then(result => ({ request: shown, result })),
    [choice.show, choice.by, choice.over, period.start, period.end, currency],
    () => {
      const result = peek<ReportResult>('reports/run', query);
      return result ? { request: shown, result } : null;
    },
    [workspace],
  );
  const data = read.data?.result ?? null;
  const state = exportState(read.data, shown, { reading: read.reading, failed: Boolean(read.failed) });
  const [listFailed, setListFailed] = useState<ReadFailure>(false);
  const loadSaved = () => {
    setListFailed(false);
    getSavedReports()
      .then(setSaved)
      .catch(error => setListFailed(readFailure(error)));
  };
  useEffect(loadSaved, []);
  const set = (key: keyof ReportChoice) => (value: string) => setChoice(c => ({ ...c, [key]: value }));
  async function save() {
    const label = t('table.savedName', {
      show: t(`show.${choice.show as (typeof SHOW)[number]}`),
      by: t(`byName.${choice.by as (typeof BY)[number]}`),
    });
    setError('');
    try {
      const report = await saveReport({ ...choice, name: label });
      setSaved(list => [...list, report]);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function remove(report: SavedReport) {
    setError('');
    try {
      await deleteReport(report.id);
      setSaved(list => list.filter(x => x.id !== report.id));
      setDeleted({ ...report, at: Date.now() });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function download() {
    const answer = read.data;
    if (!answer || exportState(answer, shown, { reading: read.reading, failed: Boolean(read.failed) }) !== 'ready') {
      return;
    }
    const { request, result } = answer;
    const by = t(`by.${request.by as (typeof BY)[number]}`);
    void saveFile(
      reportFileName(request),
      reportCsv(result, { by, total: t('table.total') }, request.currency),
      'text/csv',
    ).catch(() => {}); // the phone app has already said why
  }
  const multi = !!data && data.over !== 'total';
  const max = Math.max(1, ...(data?.rows ?? []).map(r => Math.abs(r.total ?? 0)));
  const known = (value: number | null) => (value === null ? '—' : format(value));
  return (
    <Card
      title={t('table.title')}
      action={
        <div className="report-actions page-actions">
          <button className="text-button" onClick={() => void save()}>
            {t('table.save')}
          </button>
          <button
            className="text-button"
            disabled={state !== 'ready'}
            onClick={download}
            aria-label={t('table.exportLabel')}
            aria-describedby={read.failed || !data ? 'report-status' : undefined}
          >
            <Download size={14} /> {t('table.export')}
          </button>
        </div>
      }
    >
      {/* The report's answer leads, on the filled panel; an empty report says so below, not as a total of zero. */}
      {data && data.rows.length > 0 && (
        <div className="report-answer" role="group" aria-label={t(`show.${choice.show}`)}>
          <span>{t(`show.${choice.show}`)}</span>
          <strong className="num">{known(data.total)}</strong>
          <small>
            {t('table.thisPeriod')}
            {/* Read again or not read: the total is the previous calculation, said beside it. */}
            {(read.reading || read.failed) && <> {t(read.failed ? 'table.previous' : 'table.updating')}</>}
            {data.pending !== 0 && data.pending !== undefined && (
              <>
                {' '}
                <PendingNote value={data.pending} format={format} />
              </>
            )}
          </small>
        </div>
      )}
      <div className="report-choices">
        <SelectField
          label={t('table.showField')}
          value={choice.show}
          onChange={set('show')}
          options={SHOW.map(value => ({ value, label: t(`show.${value}`) }))}
        />
        <SelectField
          label={t('table.groupBy')}
          value={choice.by}
          onChange={set('by')}
          options={BY.map(value => ({ value, label: t(`by.${value}`) }))}
        />
        <SelectField
          label={t('table.time')}
          value={choice.over}
          onChange={set('over')}
          options={OVER.map(value => ({ value, label: t(`over.${value}`) }))}
        />
      </div>
      {deleted && (
        <UndoNotice
          key={deleted.at}
          name={deleted.name}
          onUndo={async () => {
            const back = await saveReport({
              name: deleted.name,
              show: deleted.show,
              by: deleted.by,
              over: deleted.over,
            });
            setSaved(list => [...list, back]);
          }}
          onDone={() => setDeleted(null)}
        />
      )}
      {listFailed && <ReadFailed what={t('table.savedWhat')} failed={listFailed} onRetry={loadSaved} />}
      {saved.length > 0 && (
        <ul className="report-saved" aria-label={t('table.saved')}>
          {saved.map(r => (
            <li key={r.id} className="chip">
              <button className="text-button" onClick={() => setChoice({ show: r.show, by: r.by, over: r.over })}>
                {r.name}
              </button>
              <button
                className="text-button"
                aria-label={t('table.delete', { name: r.name })}
                onClick={() => void remove(r)}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {read.failed ? (
        <div id="report-status" className={data ? undefined : 'report-status'}>
          <ReadFailed what={t('table.readWhat')} onRetry={read.retry} />
        </div>
      ) : (
        !data && (
          <p id="report-status" className="muted report-status" role="status">
            {t('table.loading')}
          </p>
        )
      )}
      {data && !data.rows.length ? (
        <Empty title={t('nothing')}>{t('table.nothingText')}</Empty>
      ) : (
        data && (
          <ScrollTable label={t('table.region')}>
            <table>
              <thead>
                <tr>
                  <th>{t(`by.${data.by as (typeof BY)[number]}`)}</th>
                  {multi &&
                    data.columns.map(c => (
                      <th key={c} className="right">
                        {c}
                      </th>
                    ))}
                  <th className="right">{t('table.total')}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map(r => (
                  <tr key={r.name}>
                    <td>
                      <span className="category-name">
                        {data.by === 'category' && <i style={{ background: colorFor(r.name) }} />}
                        {data.by === 'category' ? categoryName(r.name) : r.name}
                      </span>
                      {!multi && (
                        <span className="usual-bars report-bar" aria-hidden="true">
                          {/* By category the bar wears its category's colour, as the dot does; other groupings share one. */}
                          <span
                            style={{
                              width: barWidth(r.total ?? 0, max),
                              background: data.by === 'category' ? colorFor(r.name) : 'var(--data)',
                            }}
                          />
                        </span>
                      )}
                    </td>
                    {multi &&
                      data.columns.map(c => (
                        <td key={c} className="right num">
                          {r.cells[c] === null ? '—' : r.cells[c] ? format(r.cells[c]) : '–'}
                        </td>
                      ))}
                    <td className="right num">
                      <strong>{known(r.total)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>{t('table.total')}</th>
                  {multi &&
                    data.columns.map(c => (
                      <th key={c} className="right num">
                        {known(c in data.columnTotals ? data.columnTotals[c] : 0)}
                      </th>
                    ))}
                  <th className="right num">{known(data.total)}</th>
                </tr>
              </tfoot>
            </table>
          </ScrollTable>
        )
      )}
      {data?.by === 'tag' && <p className="form-hint">{t('table.tagNote')}</p>}
      {!!data?.more && <p className="form-hint">{t('table.more', { count: data.more })}</p>}
      <LeftOut count={data?.unconverted} />
    </Card>
  );
}
