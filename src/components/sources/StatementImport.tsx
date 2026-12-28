// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Statement import: choose a file, preview new/duplicate/conflicting rows, then import.
import '../../i18n/text/statement';

import { ChevronLeft, ChevronRight, Upload } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { i18n } from '../../i18n';
import { api } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
type Row = {
  sheet: string;
  row: number;
  kind: string;
  identity: string;
  status: 'new' | 'duplicate' | 'conflict';
  record: {
    name?: string;
    description?: string;
    kind?: string;
    closedAt?: string;
    date?: string;
    invested?: string;
    pnl?: string;
    amount?: string;
    currency: string;
  };
  saved?: { pnl?: string; amount?: string; invested?: string };
};
type Preview = {
  id: string;
  archiveId: string;
  rows: Row[];
  errors: { sheet: string; row: number; message: string }[];
  ignored: string[];
  warnings: string[];
  counts: { new: number; duplicates: number; conflicts: number; invalid: number };
};
/** What the source's importer asks for, from its manifest; `confirm` is what else the person vouches for. */
export type Importer = {
  id: string;
  label: string;
  accepts: string[];
  help?: string;
  formats?: boolean;
  confirm?: string;
};
// Activity kinds with a plain name in the preview (others show as reported).
const NAMED_KINDS = ['TradeOpen', 'TradeClose', 'Adjustment'] as const;
const isNamed = (kind: string): kind is (typeof NAMED_KINDS)[number] =>
  (NAMED_KINDS as readonly string[]).includes(kind);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each path has its own answer, read by its caller
const request = (path: string, input: unknown) => api<any>(`statements/${path}`, input);
function content(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error(i18n.t('statement:readError')));
    reader.readAsDataURL(file);
  });
}
export function StatementImport({
  archiveId,
  label,
  provider,
  importer,
  onDone,
}: {
  archiveId: string;
  label: string;
  provider: string;
  importer: Importer;
  onDone: (result: { added: number; duplicates: number; skipped: number }) => void;
}) {
  const { t } = useTranslation('statement');
  const { format } = usePreferences();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [preview, setPreview] = useState<Preview | null>(null),
    [skip, setSkip] = useState(false),
    [filter, setFilter] = useState('all'),
    [page, setPage] = useState(0);
  async function parse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget),
      file = f.get('file') as File;
    if (!file?.size || file.size > 8000000) {
      setError(t('fileError'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await request('preview', {
        archiveId,
        importerId: importer.id,
        fileName: file.name,
        content: await content(file),
        dateFormat: f.get('dateFormat'),
        numberFormat: f.get('numberFormat'),
        delimiter: f.get('delimiter'),
      });
      setPreview(data);
      setSkip(false);
      setFilter('all');
      setPage(0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      onDone(await request('apply', { previewId: preview.id, skipProblems: skip }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const formats = importer.formats !== false;
  const money = (value: string | undefined, row: Row, sign = false) =>
    value ? format(Number(value), row.record.currency, { sign }) : '—';
  // Only statements with closed trades report P/L; others get the room back.
  const trades = Boolean(preview?.rows.some(r => r.kind === 'trade'));
  const rows = preview?.rows.filter(r => filter === 'all' || r.status === filter) || [],
    pages = Math.max(1, Math.ceil(rows.length / 50)),
    shown = rows.slice(page * 50, page * 50 + 50);
  return (
    <div className="statement-import">
      <h2>{t('heading', { provider })}</h2>
      <p>
        {/* The label is a child, never parsed as markup. */}
        <Trans t={t} i18nKey="intro" components={[<strong key="label">{label}</strong>]} />
      </p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {!preview && (
        <form onSubmit={parse}>
          <label>
            {importer.label}
            <input type="file" name="file" accept={importer.accepts.join(',')} required disabled={busy} />
          </label>
          {formats && (
            <>
              <div className="form-row">
                <label>
                  {t('dateOrder')}
                  <SelectField
                    label={t('dateFormat')}
                    name="dateFormat"
                    defaultValue="dmy"
                    options={[
                      { value: 'dmy', label: t('dmy') },
                      { value: 'mdy', label: t('mdy') },
                    ]}
                  />
                </label>
                <label>
                  {t('numberFormat')}
                  <SelectField
                    label={t('numberFormatLabel')}
                    name="numberFormat"
                    defaultValue="dot"
                    options={[
                      { value: 'dot', label: '1,234.56' },
                      { value: 'comma', label: '1.234,56' },
                    ]}
                  />
                </label>
              </div>
              <label>
                {t('delimiter')}
                <SelectField
                  label={t('delimiterLabel')}
                  name="delimiter"
                  defaultValue=","
                  options={[
                    { value: ',', label: t('comma') },
                    { value: ';', label: t('semicolon') },
                  ]}
                />
              </label>
            </>
          )}
          <label className="check">
            <input type="checkbox" required disabled={busy} />
            <span>
              {t('belongs')} {importer.confirm}
            </span>
          </label>
          <p className="form-hint">{t('help', { help: importer.help ?? '' })}</p>
          <Button variant="primary" className="wide" disabled={busy}>
            <Upload size={16} />
            {t(busy ? 'reading' : 'preview')}
          </Button>
        </form>
      )}
      {preview && (
        <>
          <div className="statement-counts">
            {Object.entries(preview.counts).map(([name, n]) => (
              <div key={name}>
                <small>{t(`counts.${name as keyof Preview['counts']}`)}</small>
                <strong>{n}</strong>
              </div>
            ))}
          </div>
          {preview.counts.duplicates > 0 && <p>{t('skipped', { count: preview.counts.duplicates })}</p>}
          <details className="detail-limitations">
            <summary>{t('coverage')}</summary>
            {preview.warnings.map(w => (
              <p key={w}>{w}</p>
            ))}
            {preview.ignored.length > 0 && <p>{t('ignored', { sheets: preview.ignored.join(', ') })}</p>}
          </details>
          <SelectField
            label={t('filter')}
            value={filter}
            onChange={v => {
              setFilter(v);
              setPage(0);
            }}
            options={[
              { value: 'all', label: t('filters.all') },
              { value: 'new', label: t('filters.new') },
              { value: 'duplicate', label: t('filters.duplicate') },
              { value: 'conflict', label: t('filters.conflict') },
            ]}
          />
          <div className="table-wrap detail-table statement-table">
            <table>
              <thead>
                <tr>
                  <th className="hide-sm">{t('location')}</th>
                  <th>{t('status')}</th>
                  <th>{t('record')}</th>
                  <th>{t('date')}</th>
                  <th>{t('amount')}</th>
                  {trades && <th>{t('pnl')}</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((row, i) => (
                  <tr key={`${row.sheet}:${row.row}:${i}`}>
                    <td className="hide-sm">
                      {row.sheet}
                      <small>{t('row', { row: row.row })}</small>
                    </td>
                    <td>{t(`statuses.${row.status}`)}</td>
                    <td className="statement-record">
                      {row.record.name || row.record.description}
                      <small>
                        {row.kind === 'trade'
                          ? t('closedTrade')
                          : isNamed(row.record.kind ?? '')
                            ? t(`kinds.${row.record.kind as (typeof NAMED_KINDS)[number]}`)
                            : row.record.kind}
                      </small>
                    </td>
                    <td>
                      {shortDate((row.record.closedAt || row.record.date)?.slice(0, 10) ?? '')}
                      <small>{(row.record.closedAt || row.record.date)?.slice(11, 19)}</small>
                    </td>
                    <td>
                      {money(row.record.invested || row.record.amount, row)}
                      {/* A conflict shows what is saved beside what the file says, in the column it is about. */}
                      {row.saved && !row.saved.pnl && (
                        <small>{t('saved', { value: money(row.saved.invested || row.saved.amount, row) })}</small>
                      )}
                    </td>
                    {trades && (
                      <td>
                        {money(row.record.pnl, row, true)}
                        {row.saved?.pnl && <small>{t('saved', { value: money(row.saved.pnl, row, true) })}</small>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="detail-pagination">
            <Button variant="secondary" aria-label={t('previous')} disabled={!page} onClick={() => setPage(page - 1)}>
              <ChevronLeft size={15} />
            </Button>
            <span>{t('page', { page: page + 1, pages })}</span>
            <Button
              variant="secondary"
              aria-label={t('next')}
              disabled={page >= pages - 1}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={15} />
            </Button>
          </div>
          {preview.errors.length > 0 && (
            <details className="statement-errors" open>
              <summary>{t('errors', { count: preview.errors.length })}</summary>
              {preview.errors.slice(0, 100).map(e => (
                <p key={e.sheet + e.row}>{t('errorRow', { sheet: e.sheet, row: e.row, message: e.message })}</p>
              ))}
            </details>
          )}
          {preview.counts.conflicts + preview.counts.invalid > 0 && (
            <label className="check">
              <input type="checkbox" checked={skip} onChange={e => setSkip(e.target.checked)} />
              <span>{t('skip')}</span>
            </label>
          )}
          <div className="form-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                void request('discard', { previewId: preview.id }).catch(() => {});
                setPreview(null);
              }}
            >
              {t('another')}
            </Button>
            <Button
              variant="primary"
              disabled={busy || (!skip && preview.counts.conflicts + preview.counts.invalid > 0)}
              onClick={apply}
            >
              {t(busy ? 'importing' : 'import')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
