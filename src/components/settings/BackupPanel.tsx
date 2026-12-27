// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Encrypted complete backup export and reviewed restore.
import '../../i18n/text/backup';

import { Download, ShieldCheck, Upload } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { api, type BackupUnread, saveFile } from '../../lib/api';
import { unreadText } from '../../lib/backupUnread';
import { deviceChoices } from '../../lib/keptfor.mjs';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
type Summary = {
  accounts: number;
  transactions: number;
  connections: number;
  archives: number;
  historyRecords: number;
  statementImports: number;
  credentialsIncluded: boolean;
  /** What this version can't read, left out of a restore. */
  unread: BackupUnread[];
  createdAt: string;
};
type Review = { summary: Summary; fingerprint: string; expectedRevision: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each path has its own answer, read by its caller
const request = (path: string, input: unknown) => api<any>(`backups/${path}`, input);
export function BackupPanel({
  onRestored,
  initialMode = 'export',
}: {
  onRestored: (result: { preferences: Record<string, string> }) => void;
  /** Opened to restore (from the first screen, someone moving from another server). */
  initialMode?: 'export' | 'restore';
}) {
  const { t } = useTranslation('backup');
  const [acknowledged, setAcknowledged] = useState(false);
  const [mode, setMode] = useState<string>(initialMode),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [unread, setUnread] = useState<BackupUnread[]>([]),
    [review, setReview] = useState<Review | null>(null),
    [backup, setBackup] = useState<unknown>(null),
    [password, setPassword] = useState('');
  async function exportBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      f = new FormData(form);
    // Checked here, so the rule is said in the app's words above the form, not in a browser bubble.
    if (String(f.get('password') ?? '').length < 12) {
      setError(t('tooShort'));
      return;
    }
    if (f.get('password') !== f.get('confirm')) {
      setError(t('mismatch'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    setUnread([]);
    try {
      // This browser's own choices only: each person's synced choices and planning figures are in the server's part.
      const preferences = deviceChoices(localStorage);
      const { unread: named = [], ...data } = await request('export', {
        password: f.get('password'),
        includeCredentials: f.get('credentials') === 'on',
        preferences,
      });
      await saveFile(`olvos-complete-${localDate()}.json`, JSON.stringify(data), 'application/json');
      setNotice(t('downloaded'));
      setUnread(named);
      form.reset();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget),
      file = f.get('file') as File;
    if (!file?.size || file.size > 60000000) {
      setError(t('tooBig'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const pass = String(f.get('password'));
      const text = await file.text();
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw Error(t('notBackup'));
      }
      const checked = await request('inspect', { backup: data, password: pass });
      setAcknowledged(false);
      setReview(checked);
      setBackup(data);
      setPassword(pass);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    if (!review || !acknowledged) return;
    setBusy(true);
    setError('');
    try {
      const result = await request('restore', { backup, password, ...review });
      setPassword('');
      onRestored(result);
    } catch (e) {
      setError((e as Error).message);
      setReview(null);
      setPassword('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="backup-panel">
      <p className="muted">{t('intro')}</p>
      <SelectField
        label={t('action')}
        value={mode}
        disabled={busy}
        onChange={v => {
          setMode(v);
          setError('');
          setNotice('');
          setUnread([]);
          setReview(null);
          setPassword('');
          setBackup(null);
        }}
        options={[
          { value: 'export', label: t('create') },
          { value: 'restore', label: t('restore') },
        ]}
      />
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert success" role="status">
          {notice}
        </div>
      )}
      {unread.length > 0 && (
        <div className="alert note" role="status">
          {unreadText(t, unread)}
        </div>
      )}
      {mode === 'export' && (
        <form className="form" onSubmit={exportBackup} noValidate>
          <label>
            {t('password')} <small className="muted">{t('passwordRule')}</small>
            <input
              type="password"
              name="password"
              aria-label={t('password')}
              autoComplete="new-password"
              minLength={12}
              maxLength={1024}
              required
              disabled={busy}
            />
          </label>
          <label>
            {t('confirm')}
            <input
              type="password"
              name="confirm"
              aria-label={t('confirmLabel')}
              autoComplete="new-password"
              minLength={12}
              required
              disabled={busy}
            />
          </label>
          <label className="backup-check">
            <input type="checkbox" name="credentials" defaultChecked disabled={busy} />
            <span>{t('includeKeys')}</span>
          </label>
          <p className="form-hint with-icon">
            <ShieldCheck size={14} /> {t('passwordNote')}
          </p>
          <Button variant="primary" className="wide" disabled={busy}>
            <Download size={16} />
            {busy ? t('encrypting') : t('download')}
          </Button>
        </form>
      )}
      {mode === 'restore' && !review && (
        <form className="form" onSubmit={inspect}>
          <label>
            {t('file')}
            <input type="file" name="file" accept=".json,application/json" required disabled={busy} />
          </label>
          <label>
            {t('password')}
            <input
              type="password"
              name="password"
              aria-label={t('restorePassword')}
              autoComplete="current-password"
              required
              disabled={busy}
            />
          </label>
          <Button variant="primary" className="wide" disabled={busy}>
            <Upload size={16} />
            {busy ? t('unlocking') : t('review')}
          </Button>
        </form>
      )}
      {mode === 'restore' && review && (
        <div className="restore-review">
          <h3>{t('reviewTitle')}</h3>
          <p>{t('created', { date: new Date(review.summary.createdAt).toLocaleString(appLocale()) })}</p>
          <dl className="backup-facts">
            {(
              ['accounts', 'transactions', 'connections', 'archives', 'historyRecords', 'statementImports'] as const
            ).map(key => (
              <div key={key}>
                <dt>{t(`counts.${key}`)}</dt>
                <dd>{review.summary[key]}</dd>
              </div>
            ))}
          </dl>
          <p>{review.summary.credentialsIncluded ? t('keysIncluded') : t('keysExcluded')}</p>
          {review.summary.unread.length > 0 && <p>{unreadText(t, review.summary.unread)}</p>}
          <label className="backup-check">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={event => setAcknowledged(event.target.checked)}
              disabled={busy}
            />
            <span>{t('acknowledge')}</span>
          </label>
          <div className="form-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setReview(null);
                setPassword('');
                setBackup(null);
              }}
            >
              {t('cancel')}
            </Button>
            <Button variant="danger" disabled={busy || !acknowledged} onClick={() => void restore()}>
              {busy ? t('restoring') : t('restoreThis')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
