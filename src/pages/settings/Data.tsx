// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Data & backups: export, backups, sync defaults, reset and erase.
import '../../i18n/text/settings';

import { PlugZap, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SYNC_INTERVALS } from '../../../shared/app/sourcehealth.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useAuth } from '../../app/auth';
import { clearDrafts } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { BackupPanel } from '../../components/settings/BackupPanel';
import { EraseDialog } from '../../components/settings/EraseDialog';
import { ResetDialog } from '../../components/settings/ResetDialog';
import { ScheduledBackups } from '../../components/settings/ScheduledBackups';
import { SharingPackDialog } from '../../components/settings/SharingPack';
import { Button } from '../../components/ui/primitives/button';
import { SelectField } from '../../components/ui/SelectField';
import { ReadFailed } from '../../components/ui/ui';
import { api, exportAll, saveFile } from '../../lib/api';
import { LOCK_KEY } from '../../lib/applock';
import { personal } from '../../lib/keptfor.mjs';
import { intervalLabel } from '../sources/shared';
import { Row } from './Row';

export function Data() {
  const { t } = useTranslation('settings');
  const { navigate, params } = useRoute();
  // Backups, starting over and erasing are the household admin's; a member sees what they can do.
  const { status } = useAuth();
  const admin = !status.person || status.person.role === 'admin';
  const [reset, setReset] = useState(false);
  const [erase, setErase] = useState(false);
  const [pack, setPack] = useState(false);
  const [error, setError] = useState('');
  function downloadAll() {
    setError('');
    exportAll()
      .then(data => saveFile(`olvos-data-${localDate()}.json`, JSON.stringify(data, null, 2), 'application/json'))
      .catch(e => setError((e as Error).message));
  }
  return (
    <>
      {admin ? (
        <section className="card settings-card" aria-label={t('data.backups')}>
          <h2>{t('data.backups')}</h2>
          <BackupPanel
            initialMode={params.restore ? 'restore' : 'export'}
            onRestored={result => {
              forgetBrowser();
              // A person's copies come back from the server's restored records, for whoever signs in.
              for (const [key, value] of Object.entries(result.preferences)) {
                if (!personal(key)) localStorage.setItem(key, value);
              }
              window.location.reload();
            }}
          />
          <ScheduledBackups />
        </section>
      ) : (
        <section className="card settings-card" aria-label={t('data.backups')}>
          <h2>{t('data.backups')}</h2>
          <p className="settings-intro">{t('household.adminData')}</p>
        </section>
      )}
      {/* How often sources sync, and a download of everything, are the whole server's: the admin's. */}
      {admin && <SyncDefault />}
      <section className="card settings-card">
        <h2>{t('data.title')}</h2>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <Row title={t('data.sources')} hint={t('data.sourcesHint')}>
          <Button variant="secondary" onClick={() => navigate('sources')}>
            <PlugZap size={15} /> {t('data.manage')}
          </Button>
        </Row>
        <Row title={t('nav.sections.health')} hint={t('nav.about.health')}>
          <Button variant="secondary" onClick={() => navigate('settings', 'health')}>
            {t('data.checkButton')}
          </Button>
        </Row>
        <Row title={t('data.pack')} hint={t('data.packHint')}>
          <Button variant="secondary" onClick={() => setPack(true)}>
            {t('data.packButton')}
          </Button>
        </Row>
        {admin && (
          <Row title={t('data.download')} hint={t('data.downloadHint')}>
            <Button variant="secondary" onClick={downloadAll}>
              <Upload size={15} style={{ transform: 'rotate(180deg)' }} /> {t('data.export')}
            </Button>
          </Row>
        )}
        {admin && (
          <>
            <Row title={t('data.startOver')} hint={t('data.startOverHint')}>
              <Button variant="danger" onClick={() => setReset(true)}>
                {t('data.startOverButton')}
              </Button>
            </Row>
            <Row title={t('data.erase')} hint={t('data.eraseHint')}>
              <Button variant="danger" onClick={() => setErase(true)}>
                {t('data.eraseButton')}
              </Button>
            </Row>
          </>
        )}
      </section>
      {pack && <SharingPackDialog onClose={() => setPack(false)} />}
      {reset && <ResetDialog onClose={() => setReset(false)} />}
      {erase && (
        <EraseDialog
          onClose={() => setErase(false)}
          onErased={() => {
            forgetBrowser();
            window.location.hash = '';
            window.location.reload();
          }}
        />
      )}
    </>
  );
}

/** Everything this browser keeps for Olvos, gone: preferences, copies and what was being typed. The phone's lock stays on. */
function forgetBrowser() {
  for (const key of Object.keys(localStorage).filter(k => k.startsWith('olvos-') && k !== LOCK_KEY)) {
    localStorage.removeItem(key);
  }
  clearDrafts();
}

/** How often connected sources sync by themselves, unless a source has its own setting. */
function SyncDefault() {
  const { t } = useTranslation('settings');
  const { t: common } = useTranslation();
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(false);
  const [lost, setLost] = useState(false);
  const load = () => {
    setUnread(false);
    api<{ syncEvery: string; unreadable?: boolean }>('settings')
      .then(s => {
        setLost(Boolean(s.unreadable));
        setValue(s.unreadable ? null : s.syncEvery);
      })
      .catch(() => setUnread(true));
  };
  useEffect(load, []);
  async function change(next: string) {
    setSaving(true);
    try {
      await api('settings', { syncEvery: next });
      setValue(next);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="card settings-card">
      <h2>{t('sync.title')}</h2>
      <Row title={t('sync.row')} hint={t('sync.hint')}>
        {value && (
          <SelectField
            label={t('sync.label')}
            disabled={saving}
            value={value}
            onChange={v => void change(v)}
            options={SYNC_INTERVALS.map(choice => ({ value: choice, label: intervalLabel(t, choice) }))}
          />
        )}
      </Row>
      {(unread || lost) && (
        <ReadFailed what={t('sync.readWhat')} failed={lost && common('errors.unreadable')} onRetry={load} />
      )}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}
