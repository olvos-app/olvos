// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What happened to this server (sign-ins, exports, restores, source changes), newest first; failed sign-ins stand out.
// Recorded on the server, never with amounts, passwords or credentials.
import '../../i18n/text/activity';

import type { TFunction } from 'i18next';
import {
  Download,
  LogIn,
  LogOut,
  type LucideIcon,
  PlugZap,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { api } from '../../lib/api';

type ActivityEntry = {
  at: string;
  kind: string;
  from?: string;
  step?: 'password' | 'code' | 'oidc' | 'invite';
  method?: 'oidc';
  recoveryCode?: boolean;
  source?: string;
  provider?: string;
  what?: 'transactions' | 'everything' | 'backup' | 'pack' | 'tax';
  credentials?: boolean;
  name?: string;
  tool?: string;
  route?: string;
  /** The household member it was, when not the admin. */
  person?: string;
  channel?: string;
};

const SHOWN = 8;
const MONTH_MS = 30 * DAY;

/** An entry as an icon, a sentence and whether it needs attention; a member's own entries say who. */
function describe(t: TFunction<'activity'>, e: ActivityEntry): { icon: LucideIcon; text: string; alert?: boolean } {
  const found = what(t, e);
  return e.person && e.kind !== 'member-joined'
    ? { ...found, text: t('log.byPerson', { text: found.text, person: e.person }) }
    : found;
}

function what(t: TFunction<'activity'>, e: ActivityEntry): { icon: LucideIcon; text: string; alert?: boolean } {
  const source = e.source ? `“${e.source}”` : t('log.aSource');
  switch (e.kind) {
    case 'notification_test':
      return { icon: ShieldCheck, text: t('log.kinds.notification_test', { channel: e.channel }) };
    case 'notification_failed':
      return { icon: ShieldAlert, text: t('log.kinds.notification_failed', { channel: e.channel }), alert: true };
    case 'mcp_token_created':
      return { icon: ShieldCheck, text: t('log.kinds.mcp_token_created', { name: e.name }) };
    case 'mcp_token_revoked':
      return { icon: ShieldCheck, text: t('log.kinds.mcp_token_revoked', { name: e.name }) };
    case 'api_read':
      return { icon: ShieldCheck, text: t('log.kinds.api_read', { route: e.route, name: e.name }) };
    case 'mcp_tool_called':
      return { icon: ShieldCheck, text: t('log.kinds.mcp_tool_called', { tool: e.tool, name: e.name }) };
    case 'signed_in':
    case 'sign-in':
      return {
        icon: LogIn,
        text:
          e.method === 'oidc'
            ? t('log.kinds.signedInSso')
            : e.recoveryCode
              ? t('log.kinds.signedInRecovery')
              : t('log.kinds.signedIn'),
        alert: e.recoveryCode,
      };
    case 'sign-in-failed':
      return {
        icon: ShieldAlert,
        text:
          e.step === 'oidc'
            ? t('log.kinds.ssoFailed')
            : e.step === 'code'
              ? t('log.kinds.wrongCode')
              : e.step === 'invite'
                ? t('log.kinds.inviteFailed')
                : t('log.kinds.wrongPassword'),
        alert: true,
      };
    case 'sign-out':
      return { icon: LogOut, text: t('log.kinds.signedOut') };
    case 'session-revoked':
      return { icon: LogOut, text: t('log.kinds.sessionRevoked') };
    case 'sign-out-everywhere':
      return { icon: LogOut, text: t('log.kinds.signedOutEverywhere') };
    case 'unreadable_forgotten':
      return { icon: ShieldAlert, text: t('log.kinds.unreadableForgotten'), alert: true };
    case 'two-factor-on':
      return { icon: ShieldCheck, text: t('log.kinds.twoFactorOn') };
    case 'two-factor-reset':
      return { icon: ShieldAlert, text: t('log.kinds.twoFactorReset'), alert: true };
    case 'recovery-codes':
      return { icon: ShieldCheck, text: t('log.kinds.recoveryCodes') };
    case 'exported':
      return {
        icon: Download,
        text:
          e.what === 'backup'
            ? e.credentials
              ? t('log.kinds.backupDownloadedCredentials')
              : t('log.kinds.backupDownloaded')
            : e.what === 'transactions'
              ? t('log.kinds.transactionsExported')
              : e.what === 'pack'
                ? t('log.kinds.packExported')
                : e.what === 'tax'
                  ? t('log.kinds.taxExported')
                  : t('log.kinds.everythingExported'),
      };
    case 'restored':
      return { icon: RotateCcw, text: t('log.kinds.restored') };
    case 'workspace-replaced':
      return { icon: RotateCcw, text: t('log.kinds.workspaceReplaced') };
    case 'member-joined':
      return { icon: UserPlus, text: t('log.kinds.memberJoined', { person: e.person }) };
    case 'erased':
      return { icon: Trash2, text: t('log.kinds.erased') };
    case 'source-added':
      return { icon: PlugZap, text: t('log.kinds.sourceAdded', { source }) };
    case 'source-reconnected':
      return { icon: PlugZap, text: t('log.kinds.sourceReconnected', { source }) };
    case 'source-changed':
      return { icon: PlugZap, text: t('log.kinds.sourceChanged', { source }) };
    case 'source-disconnected':
      return { icon: PlugZap, text: t('log.kinds.sourceDisconnected', { source }) };
    case 'source-removed':
      return { icon: Trash2, text: t('log.kinds.sourceRemoved', { source }) };
    case 'account-forgotten':
      return { icon: Trash2, text: t('log.kinds.accountForgotten', { source }) };
    case 'beneficiary_added':
      return { icon: UserPlus, text: t('log.kinds.beneficiary_added', { name: e.name }) };
    case 'beneficiary_code':
      return { icon: ShieldCheck, text: t('log.kinds.beneficiary_code', { name: e.name }) };
    case 'beneficiary_removed':
      return { icon: Trash2, text: t('log.kinds.beneficiary_removed', { name: e.name }) };
    case 'release_requested':
      return {
        icon: ShieldAlert,
        text: t(e.from === 'inactivity' ? 'log.kinds.release_inactive' : 'log.kinds.release_requested', {
          name: e.name,
        }),
        alert: true,
      };
    case 'release_read':
      return { icon: ShieldAlert, text: t('log.kinds.release_read', { name: e.name }), alert: true };
    case 'release_refused':
      return { icon: ShieldAlert, text: t('log.kinds.release_refused'), alert: true };
    case 'release_stopped':
      return { icon: ShieldCheck, text: t('log.kinds.release_stopped') };
    default:
      return { icon: ShieldCheck, text: e.kind };
  }
}

const when = (at: string) =>
  new Date(at).toLocaleString(appLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function ActivityLog() {
  const { t } = useTranslation('activity');
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    api<{ entries: ActivityEntry[] }>('activity')
      .then(r => live && setEntries(r.entries))
      .catch(e => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, []);
  const failed = (entries ?? []).filter(
    e => e.kind === 'sign-in-failed' && Date.now() - Date.parse(e.at) < MONTH_MS,
  ).length;
  const shown = all ? (entries ?? []) : (entries ?? []).slice(0, SHOWN);
  return (
    <section className="card settings-card" aria-labelledby="activity-title">
      <h2 id="activity-title">{t('log.title')}</h2>
      <p className="muted">{t('log.intro')}</p>
      {error && <div className="alert error">{error}</div>}
      {entries && (
        <p className="activity-facts">
          <span className={`chip${failed ? ' negative' : ' on'}`}>
            {failed ? t('log.failed', { count: failed }) : t('log.noFailed')}
          </span>
        </p>
      )}
      {entries && !entries.length && <p className="muted">{t('log.nothing')}</p>}
      {shown.length > 0 && (
        <ol className="activity-list">
          {shown.map((e, i) => {
            const { icon: Icon, text, alert } = describe(t, e);
            return (
              <li key={`${e.at}-${i}`} className={alert ? 'alert-row' : undefined}>
                <Icon size={15} aria-hidden="true" />
                <span className="activity-text">{text}</span>
                <span className="activity-meta">
                  <time dateTime={e.at}>{when(e.at)}</time>
                  {e.from && e.from !== 'inactivity' && <span>{e.from}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {entries && entries.length > SHOWN && (
        <button className="text-button" onClick={() => setAll(!all)}>
          {all ? t('log.showFewer') : t('log.showAll', { count: entries.length })}
        </button>
      )}
    </section>
  );
}
