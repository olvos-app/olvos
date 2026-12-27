// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Import any bank or app file: preview, then confirm. Nothing is saved before confirming; re-imports add nothing. A
// statement can bring its own account: the file comes first, and the account it describes is made with its rows.
import '../../i18n/text/import';

import { Download, FileUp } from 'lucide-react';
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { periodRange } from '../../../shared/core/period.mjs';
import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import {
  commitImport,
  createFromImport,
  type ImportMapping,
  type ImportPreview,
  NEW_ACCOUNT,
  previewImport,
} from '../../lib/api';
import { currencyOptions } from '../../lib/currencies';
import { fileText } from '../../lib/filetext';
import { factsText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import type { Workspace } from '../../types';
import { AccountDialog } from '../accounts/AccountDialog';
import { StatementCompare } from '../sources/StatementCompare';
import { Button } from '../ui/primitives/button';
import { SampleRefusal } from '../ui/SampleRefusal';
import { SelectField } from '../ui/SelectField';
import { Dialog } from '../ui/ui';

const NONE = '__none';
const DATES = ['dmy', 'mdy', 'ymd'] as const;
const DECIMALS = [
  { value: '.', label: '1,234.56' },
  { value: ',', label: '1.234,56' },
];
const COLUMNS = [
  'date',
  'description',
  'amount',
  'debit',
  'credit',
  'direction',
  'currency',
] as const satisfies readonly (keyof ImportMapping)[];

export function ImportFile({
  workspace,
  defaultAccount,
  onClose,
}: {
  workspace: Workspace;
  defaultAccount?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('import');
  const member = useIsMember();
  const { reload, period, setPeriod } = useData();
  const { navigate } = useRoute();
  // Opened before any account existed: this file is how the person starts, and its spending is what comes next.
  const [firstRun] = useState(() => !workspace.accounts.length);
  const { format, hidden } = usePreferences();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const initial = defaultAccount ?? workspace.accounts[0]?.id ?? NEW_ACCOUNT;
  const [accountId, setAccountId] = useState(initial);
  // Chosen by the person: what the file matches no longer decides.
  const [picked, setPicked] = useState(Boolean(defaultAccount));
  const [accountName, setAccountName] = useState<string | null>(null);
  // Asked when the file doesn't say: a required choice, never a silent guess.
  const [currency, setCurrency] = useState('');
  const [mapping, setMapping] = useState<Partial<ImportMapping>>({});
  const [accounts, setAccounts] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  // Whether the preview shown is of the choices as they are now: only then can it be imported.
  const [current, setCurrent] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [over, setOver] = useState(false);
  const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [keepOverlaps, setKeepOverlaps] = useState(false);
  const [flip, setFlip] = useState<boolean | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  // Each file chosen counts once, so a new file of the same name starts its comparison afresh.
  const [loads, setLoads] = useState(0);
  const request = file && { ...file, accountId, mapping, accounts, keepOverlaps, flip, currency };
  const statement = preview?.statement ?? null;
  const creating = accountId === NEW_ACCOUNT;

  useEffect(() => {
    if (!request) return;
    let live = true;
    setError('');
    setCurrent(false);
    previewImport(request)
      .then(result => {
        if (!live) return;
        setPreview(result);
        setCurrent(true);
      })
      // The last preview stays, so its columns can still be chosen again.
      .catch(e => live && setError((e as Error).message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- these are what `request` is made of
  }, [file, accountId, mapping, accounts, keepOverlaps, flip, currency]);

  // Where the file goes, from what it says: the account with its identity, else a new one when it names an account or
  // there is none yet. A plain list of movements keeps the account chosen before.
  useEffect(() => {
    if (picked || !statement) return;
    const target = statement.match ?? (statement.identity || !workspace.accounts.length ? NEW_ACCOUNT : null);
    if (target && target !== accountId) setAccountId(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- decided once per statement read
  }, [statement]);

  async function choose(chosen?: File) {
    if (!chosen) return;
    setMapping({});
    setAccounts({});
    setKeepOverlaps(false);
    setFlip(undefined);
    setPreview(null);
    setAccountName(null);
    if (!defaultAccount) {
      setPicked(false);
      setAccountId(initial);
    }
    setFile({ name: chosen.name, text: await fileText(chosen) });
    setLoads(n => n + 1);
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    void choose(event.dataTransfer.files[0]);
  }
  async function confirm() {
    if (!request) return;
    setSaving(true);
    setError('');
    try {
      const result = creating
        ? await createFromImport({ ...request, accountName: name.trim() })
        : await commitImport(request);
      await reload();
      // Opened on a period the file doesn't touch, the new rows would look missing: the page moves to the last month
      // they cover.
      const dates = preview?.dates;
      // An open end of the period (All) takes in every date; a file that spans the whole period still overlaps it.
      const overlaps =
        dates && (!period.end || dates.from <= period.end) && (!period.start || dates.to >= period.start);
      if (dates && !overlaps) {
        setPeriod(periodRange('month', dates.to));
      }
      if (firstRun) navigate('cash-flow');
      const already = 'alreadyIn' in result ? result.alreadyIn : undefined;
      window.dispatchEvent(
        new CustomEvent('olvos:notice', {
          detail: already
            ? t('alreadyIn', { name: already })
            : t('imported', { count: result.added, skipped: result.skipped }),
        }),
      );
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  const options = workspace.accounts.map(a => ({ value: a.id, label: `${a.name} (${a.currency})` }));
  const proposedName =
    [statement?.name ?? statement?.institution, statement?.identity].filter(Boolean).join(' ') || t('create.name');
  const name = accountName ?? proposedName;
  const shownCurrency = creating
    ? (statement?.currency ?? (currency || undefined))
    : workspace.accounts.find(a => a.id === accountId)?.currency;
  // A file of several accounts has nowhere to go yet: those accounts are added first.
  const nowhere = Boolean(preview?.fileAccounts.length) && !workspace.accounts.length;
  // Nothing found that a statement has: no date column, and no amount in any form.
  const unread = Boolean(
    preview &&
    !preview.fresh &&
    !preview.existing &&
    !preview.mapping.date &&
    !preview.mapping.amount &&
    !preview.mapping.debit &&
    !preview.mapping.credit,
  );
  const pickAccount = (value: string) => {
    setPicked(true);
    setAccountId(value);
  };
  const columns = [
    { value: NONE, label: t('notInFile') },
    ...(preview?.headers ?? []).map(h => ({ value: h, label: h })),
  ];
  const dates = DATES.map(value => ({ value, label: t(`dates.${value}`) }));
  const set = (key: keyof ImportMapping, value: string) =>
    setMapping(m => ({ ...m, [key]: value === NONE ? null : value }));
  // The sample holds no real entries (the server refuses them too): the way on is Start with my own data.
  if (workspace.demo) {
    return (
      <Dialog title={t('title')} onClose={onClose}>
        <SampleRefusal text={t(member ? 'demoMember' : 'demo')} member={member} onClose={onClose} />
      </Dialog>
    );
  }
  return (
    <>
      {/* Guarded: a chosen file and its settings are asked about before an outside tap or Back throws them away. */}
      <Dialog title={t('title')} onClose={onClose} guard>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div
          className={`drop-zone${over ? ' over' : ''}${file ? ' has-file' : ''}`}
          onDragOver={e => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          <FileUp size={20} />
          {/* A phone has nothing to drop: there it asks to choose one. */}
          <strong>{file ? file.name : touch ? t('chooseFile') : t('drop')}</strong>
          {!file && <small>{t('formats')}</small>}
          <Button variant="secondary" type="button" onClick={() => input.current?.click()}>
            {file ? t('chooseAnother') : t('chooseFile')}
          </Button>
          <input
            ref={input}
            type="file"
            hidden
            aria-label={t('fileLabel')}
            accept=".csv,.tsv,.txt,.ofx,.qfx,.qif,.xml,.camt,.053"
            onChange={e => {
              void choose(e.target.files?.[0]);
              // The same file can be chosen again once it's corrected.
              e.target.value = '';
            }}
          />
        </div>
        {preview && !preview.fileAccounts.length && options.length > 0 && (
          <label className="form-label">
            {t('account')}
            <SelectField
              label={t('destination')}
              value={accountId}
              onChange={pickAccount}
              options={[...options, { value: NEW_ACCOUNT, label: t('create.option') }]}
            />
            {statement?.match && statement.match === accountId && (
              <small className="muted">
                {statement.identity ? t('matched', { identity: statement.identity }) : t('matchedFile')}
              </small>
            )}
            {!creating && statement?.balanceChange && (
              <small className="muted">
                {statement.balanceChange.amount === null
                  ? t('becomesUnknown', { date: shortDate(statement.balanceChange.date) })
                  : t('balanceChange', {
                      date: shortDate(statement.balanceChange.date),
                      amount: format(
                        Number(statement.balanceChange.amount) * (statement.kind === 'Debt' ? -1 : 1),
                        shownCurrency,
                      ),
                    })}
              </small>
            )}
          </label>
        )}
        {file && preview?.format === 'ofx' && !preview.fileAccounts.length && !creating && accountId && (
          <StatementCompare key={`${loads}:${accountId}`} file={file} accountId={accountId} />
        )}
        {preview && !preview.fileAccounts.length && creating && (
          <section className="import-new" aria-labelledby="import-new-title">
            <h3 id="import-new-title">{t('create.title')}</h3>
            <p>{[statement?.institution, statement?.identity, statement?.currency].filter(Boolean).join(', ')}</p>
            <label className="form-label">
              {t('create.nameLabel')}
              <input value={name} maxLength={80} required onChange={e => setAccountName(e.target.value)} />
            </label>
            {!statement?.currency && (
              <label className="form-label">
                {t('create.currency')}
                <SelectField
                  label={t('create.currency')}
                  value={currency}
                  onChange={setCurrency}
                  options={currencyOptions()}
                  placeholder={t('create.chooseCurrency')}
                  required
                />
              </label>
            )}
            <p className="import-new-balance">
              {statement?.balance
                ? t('create.balance', {
                    amount: format(
                      Number(statement.balance.amount) * (statement.kind === 'Debt' ? -1 : 1),
                      shownCurrency,
                    ),
                    date: shortDate(statement.balance.date),
                  })
                : t('create.unknown')}
            </p>
          </section>
        )}
        {nowhere && (
          <div className="alert warning" role="alert">
            {t('severalFirst')}{' '}
            <Button variant="link" onClick={() => setAdding(true)}>
              {t('addAccount')}
            </Button>
          </div>
        )}
        {preview && preview.fileAccounts.length > 0 && (
          <div className="form">
            <p className="muted">{t('fileAccounts', { count: preview.fileAccounts.length })}</p>
            {preview.fileAccounts.map(name => (
              <label key={name} className="form-label">
                {name}
                <SelectField
                  label={t('accountFor', { name })}
                  value={accounts[name] ?? NONE}
                  onChange={v => setAccounts(a => ({ ...a, [name]: v === NONE ? '' : v }))}
                  options={[{ value: NONE, label: t('dontImport') }, ...options]}
                />
              </label>
            ))}
          </div>
        )}
        {preview && (
          <>
            {/* A table with neither a date nor an amount column isn't read as a statement: said in one line, and its
                columns can still be chosen by hand below. */}
            {unread ? (
              <p className="alert warning" role="status">
                {t('unread')}
              </p>
            ) : (
              <p className="import-summary" role="status">
                <strong>{preview.formatName}</strong>:{' '}
                {factsText([
                  t('fresh', { count: preview.fresh }),
                  preview.existing > 0 && t('existing', { count: preview.existing }),
                  preview.ignored > 0 && t('ignored', { count: preview.ignored }),
                ])}
                .
              </p>
            )}
            {preview.overlaps > 0 && (
              <label className="check">
                <input type="checkbox" checked={keepOverlaps} onChange={e => setKeepOverlaps(e.target.checked)} />
                <span>
                  {t('overlaps', { count: preview.overlaps, example: preview.overlapExamples[0].description })}
                </span>
              </label>
            )}
            {preview.flippable && (
              <label className="check">
                <input type="checkbox" checked={preview.flipped} onChange={e => setFlip(e.target.checked)} />
                <span>{t('flipped')}</span>
              </label>
            )}
            {preview.currencyMismatch && (
              <div className="alert warning" role="alert">
                {t('currencyMismatch', { currency: preview.currencyMismatch })}
              </div>
            )}
            {preview.problemCount > 0 && (
              <p className="form-hint">
                {t('problems', {
                  count: preview.problemCount,
                  row: preview.problems[0].row,
                  message: preview.problems[0].message,
                })}
              </p>
            )}
            {!preview.datesSure && preview.mapping.date && (
              <label className="form-label">
                {t('dateOrderQuestion')}
                <SelectField
                  label={t('dateOrder')}
                  value={preview.mapping.dates}
                  onChange={v => set('dates', v)}
                  options={dates}
                />
              </label>
            )}
            {preview.headers.length > 0 && (
              <details className="recurring-stopped" open={!preview.fresh || preview.columnsGuessed}>
                <summary>{t('checkRead')}</summary>
                <div className="import-mapping">
                  {COLUMNS.map(key => (
                    <label key={key} className="form-label">
                      {t(`columns.${key}`)}
                      <SelectField
                        label={t('column', { name: t(`columns.${key}`) })}
                        value={(preview.mapping[key] as string | null) ?? NONE}
                        onChange={v => set(key, v)}
                        options={columns}
                      />
                    </label>
                  ))}
                  {preview.datesSure && (
                    <label className="form-label">
                      {t('datesLabel')}
                      <SelectField
                        label={t('dateOrder')}
                        value={preview.mapping.dates}
                        onChange={v => set('dates', v)}
                        options={dates}
                      />
                    </label>
                  )}
                  <label className="form-label">
                    {t('numbers')}
                    <SelectField
                      label={t('numberStyle')}
                      value={preview.mapping.decimal}
                      onChange={v => set('decimal', v)}
                      options={DECIMALS}
                    />
                  </label>
                </div>
              </details>
            )}
            {preview.sample.length > 0 && (
              <ul className="recurring-list import-sample" aria-label={t('firstRows')}>
                {preview.sample.map((row, i) => (
                  <li key={i} className="upcoming-row">
                    <span>{row.description}</span>
                    <small className="muted">{shortDate(row.date)}</small>
                    <strong className={`num${row.kind === 'Income' ? ' positive' : ''}`}>
                      {row.kind === 'Expense' ? '−' : ''}
                      {/* Before a currency is chosen the number itself, without a symbol. */}
                      {shownCurrency
                        ? format(Number(row.amount), shownCurrency)
                        : hidden
                          ? '••••'
                          : Number(row.amount).toLocaleString(appLocale(), {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                    </strong>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {!file && (
          <a href="/sample-transactions.csv" download className="text-button">
            <Download size={14} />
            {t('sample')}
          </a>
        )}
        <div className="form-actions">
          {/* Why the import waits, beside the button that waits. */}
          {Boolean(preview?.fresh) && creating && (!name.trim() || !shownCurrency) && (
            <small className="form-hint">{!shownCurrency ? t('needCurrency') : t('needName')}</small>
          )}
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={
              saving ||
              !current ||
              !preview?.fresh ||
              Boolean(preview?.currencyMismatch) ||
              (creating && (!name.trim() || !shownCurrency))
            }
            onClick={() => void confirm()}
          >
            {saving
              ? t('importing')
              : !preview?.fresh
                ? t('import')
                : creating
                  ? t('create.confirm', { count: preview.fresh })
                  : t('importCount', { count: preview.fresh })}
          </Button>
        </div>
      </Dialog>
      {adding && <AccountDialog account={null} defaultKind="Cash" onClose={() => setAdding(false)} />}
    </>
  );
}
