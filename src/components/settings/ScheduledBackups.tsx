// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Shows whether automatic backups are running, with the two actions people want from them.
import '../../i18n/text/backup';

import type { TFunction } from 'i18next';
import { Download, Save } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { api, type BackupSchedule, latestBackup, runBackup, saveFile } from '../../lib/api';
import { unreadText } from '../../lib/backupUnread';
import { shortDate } from '../../lib/model';
import { Button } from '../ui/primitives/button';
import { SetupGuide } from '../ui/SetupGuide';
import { ReadFailed } from '../ui/ui';

function schedule(t: TFunction<'backup'>, status: BackupSchedule) {
  if (!status.enabled) return t('scheduled.off');
  const every = status.every === 'weekly' ? t('scheduled.weekly') : t('scheduled.daily');
  const kept = t('scheduled.kept', { every, keep: status.keep });
  if (status.lastAt) return kept;
  return status.waiting ? t('scheduled.waiting', { kept }) : t('scheduled.first', { kept });
}

/** A backup that was saved and one that was test restored are two facts, each with its own date. */
function BackupFacts({ status }: { status: BackupSchedule }) {
  const { t } = useTranslation('backup');
  if (!status.enabled || !status.lastAt) return null;
  const { checked } = status;
  const count = (n: number) => n.toLocaleString(appLocale());
  return (
    <dl className="backup-facts">
      <div>
        <dt>{t('scheduled.lastSaved')}</dt>
        <dd>
          <strong>{shortDate(status.lastAt)}</strong>
          <small>{t('scheduled.savedCount', { count: status.count ?? 0, n: count(status.count ?? 0) })}</small>
        </dd>
      </div>
      <div>
        <dt>{t('scheduled.testRestore')}</dt>
        <dd>
          <strong>{checked ? shortDate(checked.at) : t('scheduled.notTested')}</strong>
          {checked && (
            <small>
              {t('scheduled.cameBack', {
                accounts: t('scheduled.accounts', { count: checked.accounts, n: count(checked.accounts) }),
                transactions: t('scheduled.transactions', {
                  count: checked.transactions,
                  n: count(checked.transactions),
                }),
              })}
            </small>
          )}
        </dd>
      </div>
    </dl>
  );
}

export function ScheduledBackups() {
  const { t } = useTranslation('backup');
  const [status, setStatus] = useState<BackupSchedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [readFailed, setReadFailed] = useState(false);
  const read = useCallback(() => {
    setReadFailed(false);
    api<{ backups: BackupSchedule }>('settings')
      .then(settings => setStatus(settings.backups))
      .catch(() => setReadFailed(true));
  }, []);
  useEffect(read, [read]);
  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const unread = unreadText(t, status?.checked?.unread);
  return (
    <div className="setting-row">
      <div>
        <strong>{t('scheduled.title')}</strong>
        {status && (
          <p>
            {schedule(t, status)}
            {!status.enabled && (
              <>
                {' '}
                <SetupGuide section="settings" />
              </>
            )}
          </p>
        )}
        {status && <BackupFacts status={status} />}
        {unread && <p className="alert note backup-unread">{unread}</p>}
        {readFailed && <ReadFailed what={t('scheduled.readWhat')} onRetry={read} />}
        {/* Only the server's own report is a failed backup; a download that failed says what went wrong as it is. */}
        {(error || status?.error) && (
          <div className="alert error" role="alert">
            {error || t('scheduled.failed', { problem: status!.error!.message })}
          </div>
        )}
      </div>
      {status?.enabled && (
        <div className="setting-control backup-actions">
          <Button
            variant="secondary"

            disabled={busy || status.waiting}
            onClick={() => void act(async () => setStatus(await runBackup()))}
          >
            <Save size={15} /> {t('scheduled.backUpNow')}
          </Button>
          <Button
            variant="secondary"

            disabled={busy || !status.count}
            onClick={() =>
              void act(async () => {
                const { name, backup } = await latestBackup();
                await saveFile(name, JSON.stringify(backup), 'application/json');
              })
            }
          >
            <Download size={15} /> {t('scheduled.downloadLatest')}
          </Button>
        </div>
      )}
    </div>
  );
}
