// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings and the household: people, alerts, notifications, backups, rates and the workspace itself.
import type { Account, Workspace } from '../../types';
import { api } from './client';

export const getWorkspace = () => api<Workspace>('workspace');
export type AlertKind = 'budget' | 'source' | 'bill' | 'price' | 'contribution' | 'news' | 'signal';
export type Alert = {
  id: string;
  kind: AlertKind;
  severity: 'attention' | 'info';
  /** What the alert says, to word it in the page language (shared/app/alerttext.mjs); title and detail are its English. */
  key?: string;
  params?: Record<string, string | number | boolean | null>;
  title: string;
  detail: string;
  notificationDetail?: string;
  action: { label: string; route: string };
  at: string;
  expiresOn: string;
};
export type AlertSettings = { enabled: Record<AlertKind, boolean>; billDays: number };
export type NotificationSettings = {
  enabled: boolean;
  includeAmounts: boolean;
  quietStart: string;
  quietEnd: string;
  kinds: Partial<Record<AlertKind, boolean>>;
  timeZone: string;
  channels: {
    id: 'ntfy' | 'webhook' | 'smtp' | 'signal';
    host: string;
    lastDelivery: string | null;
    lastError: string | null;
  }[];
};
export type NotificationPreferences = Omit<NotificationSettings, 'channels' | 'timeZone'>;
export const getNotificationSettings = () => api<NotificationSettings>('notifications/settings');
export const saveNotificationSettings = (settings: Partial<NotificationPreferences>) =>
  api<NotificationSettings>('notifications/settings', settings);
export const testNotification = (channel: 'ntfy' | 'webhook' | 'smtp' | 'signal') =>
  api<NotificationSettings>('notifications/test', { channel });
export const getAlerts = () => api<{ items: Alert[]; settings: AlertSettings }>('alerts');
export const getAlertSettings = () => api<AlertSettings>('alerts/settings');
export const saveAlertSettings = async (settings: Partial<AlertSettings>) => {
  const result = await api<AlertSettings>('alerts/settings', settings);
  window.dispatchEvent(new Event('olvos:alerts-changed'));
  return result;
};
export const respondToAlert = (id: string, mode: 'dismiss' | 'snooze') =>
  api<{ saved: boolean }>('alerts/respond', { id, mode, ...(mode === 'snooze' ? { days: 1 } : {}) });
export type DataHealthArea = 'sources' | 'prices' | 'fx' | 'transfers' | 'categories' | 'coverage' | 'lots';
export type DataHealthReport = {
  generatedOn: string;
  summary: { attention: number; info: number };
  checks: { area: DataHealthArea; status: 'checked' | 'unavailable' }[];
  issues: {
    id: string;
    area: DataHealthArea;
    severity: 'attention' | 'info';
    title: string;
    detail: string;
    key?: string;
    params?: { count?: number; limit?: boolean };
    affected: { id: string; name: string }[];
    action: { label: string; route: string };
  }[];
};
export const getDataHealth = (currency: string) =>
  api<DataHealthReport>(`health/data?currency=${encodeURIComponent(currency)}`);
/** What a person changed: `was` is an account as this page read it; `all` says everything the page showed is removed. */
export type AccountChanges = {
  add?: Account[];
  change?: { was: Account; now: Account }[];
  remove?: Account[];
  all?: boolean;
  /** The rows of each account removed, as this page read them (`rowsOf`). */
  rows?: Rows;
};
/** What each account's rows are, by account id: deleting an account is checked against what the page read. */
export type Rows = Record<string, string>;
/** What a page read before deleting: each account's rows, and the accounts themselves as one short revision. */
export type Seen = { rows: Rows; accounts: string };
export const rowsOf = (ids: string[] = []) =>
  api<Seen>(`workspace/rows${ids.length ? `?${ids.map(id => `account=${encodeURIComponent(id)}`).join('&')}` : ''}`);
export const changeAccounts = (input: AccountChanges & { demo: boolean }) =>
  api<Workspace & { undoToken?: string }>('workspace/change', input);
/** Leaves the sample this page shows; one already left is answered with the workspace as it is. */
export const leaveSample = ({ rows, accounts }: Seen) => api<Workspace>('workspace/sample/leave', { accounts, rows });
/** Starts with an empty workspace: the accounts this page shows, and the sample if it is that, in one step. */
export const resetWorkspace = ({ demo }: Workspace, { rows, accounts }: Seen) =>
  api<Workspace & { undoToken?: string }>('workspace/reset', { demo, accounts, rows });
export const loadSample = () => api<Workspace>('workspace/sample/load', {});
/** The people who sign in to this Olvos (server/access/people.mjs); the admin first. */
export type HouseholdPerson = {
  id: string;
  name: string | null;
  role: 'admin' | 'member';
  createdAt?: string;
  joined: boolean;
};
export type Household = { available: boolean; people: HouseholdPerson[] };
export const getHousehold = () => api<Household>('household');
export const addMember = (name: string) => api<{ person: HouseholdPerson; token: string }>('household/add', { name });
export const reinviteMember = (id: string) =>
  api<{ person: HouseholdPerson; token: string }>('household/reinvite', { id });
export const removeMember = (id: string) => api<{ removed: boolean }>('household/remove', { id });
/** What a beneficiary can be shown (server/access/beneficiaries.mjs). */
export const BENEFICIARY_PARTS = ['accounts', 'investments', 'debts', 'recurring', 'letter', 'kit'] as const;
export type BeneficiaryPart = (typeof BENEFICIARY_PARTS)[number];
export type BeneficiaryRequest = { stage: 'waiting' | 'open'; at: string; opensAt: string };
export type Beneficiary = {
  id: string;
  name: string;
  sees: BeneficiaryPart[];
  createdAt: string;
  request: BeneficiaryRequest | null;
};
/** Where things are and who to call: printable, and a part a beneficiary can be shown. Never a password. */
export type ContinuityKit = {
  documents: { id?: string; what: string; where: string }[];
  contacts: { id?: string; name: string; role: string; reach: string }[];
  backups: string;
  checkedAt?: string | null;
};
export type Beneficiaries = {
  available: boolean;
  letter: string;
  kit: ContinuityKit;
  waitDays: number;
  idleDays: number | null;
  people: Beneficiary[];
};
export const getBeneficiaries = () => api<Beneficiaries>('beneficiaries');
export const saveBeneficiaries = (input: {
  letter?: string;
  kit?: ContinuityKit;
  waitDays?: number;
  idleDays?: number | null;
}) => api<Beneficiaries>('beneficiaries/save', input);
export const checkKit = () => api<Beneficiaries>('beneficiaries/kit/checked', {});
/** The answer holds the person's release code: shown once, never again. */
export const addBeneficiary = (name: string, sees: BeneficiaryPart[]) =>
  api<Beneficiaries & { code: string; id: string }>('beneficiaries/add', { name, sees });
export const changeBeneficiary = (id: string, sees: BeneficiaryPart[]) =>
  api<Beneficiaries>('beneficiaries/change', { id, sees });
export const renewBeneficiary = (id: string) =>
  api<Beneficiaries & { code: string; id: string }>('beneficiaries/renew', { id });
export const removeBeneficiary = (id: string) => api<Beneficiaries>('beneficiaries/remove', { id });
export const stopRelease = () => api<Beneficiaries>('beneficiaries/stop', {});
export const getWaitingReleases = () =>
  api<{ waiting: (BeneficiaryRequest & { id: string; name: string })[] }>('beneficiaries/waiting');
/** What a beneficiary reads once the wait has passed: only the parts chosen for them. */
export type ReleaseRow = {
  institution: string | null;
  name: string;
  kind: string;
  currency: string;
  balance: string | null;
  asOf: string | null;
};
export type ReleaseSummary = {
  name: string;
  at: string;
  accounts?: ReleaseRow[];
  debts?: ReleaseRow[];
  investments?: {
    account: string | null;
    name: string;
    symbol: string | null;
    value: string | null;
    currency: string;
  }[];
  recurring?: { name: string; next: string; amount: string; currency: string }[];
  letter?: string;
  kit?: ContinuityKit;
};
export type ReleaseAnswer =
  { stage: 'waiting'; opensAt: string } | { stage: 'open'; until: string; summary: ReleaseSummary };
/** A beneficiary's release code, sent without a session. */
export const sendReleaseCode = (code: string) => api<ReleaseAnswer>('release', { code });
/** A kind of saved value a backup holds that this version can't read; `member`: a household member's own. */
export type BackupUnread = { kind: string; member: boolean };
export type BackupSchedule = {
  enabled: boolean;
  every?: string;
  keep?: number;
  count?: number;
  lastAt?: string | null;
  waiting?: boolean;
  error?: { at: string; message: string } | null;
  /** The last test restore of a kept backup: when, and what came back. */
  checked?: { at: string; name: string; accounts: number; transactions: number; unread?: BackupUnread[] } | null;
};
export const runBackup = () => api<BackupSchedule>('backups/now', {});
export const latestBackup = () => api<{ name: string; backup: unknown }>('backups/latest', {});
export const eraseEverything = () => api<{ erased: boolean }>('erase', { confirm: 'ERASE' });
/** One unit of `from` in `to`, a point per day reference rates were published, over the last months. */
export const getRateSeries = (query: { from: string; to: string; months: 3 | 12 | 60 }) =>
  api<{ points: { date: string; rate: number }[] }>('fx/series', query);

export const REVIEW_GROUPS = ['transactions', 'plans', 'data'] as const;
export type ReviewGroup = (typeof REVIEW_GROUPS)[number];
/** What the household agreed, or proposes: shared categories and their split, a reserve, and who reviews what. */
export type AgreementTerms = {
  shared: { categories: string[]; split: 'equal' | 'custom'; parts: Record<string, number> };
  reserve: { amount: string; currency: string; accountIds: string[] } | null;
  reviews: Partial<Record<ReviewGroup, string>>;
};
export type Agreement =
  | { available: false }
  | (AgreementTerms & {
      available: true;
      me: string;
      people: { id: string; name: string | null }[];
      agreedAt: number | null;
      proposal: { by: string; at: number; terms: AgreementTerms; accepted: string[] } | null;
      partsFit: boolean;
      jointAccounts: { id: string; name: string; currency: string }[];
      figures: {
        month: string;
        currency: string;
        spent: string | null;
        yourPart: string | null;
        youPaid: string | null;
        share: number;
        reserve: { target: string; currency: string; held: string | null } | null;
      };
    });
export const getAgreement = (currency: string) => api<Agreement>('agreement', { currency });
export const proposeAgreement = (terms: AgreementTerms & { currency: string }) =>
  api<Agreement>('agreement/propose', terms);
export const answerAgreement = (answer: { accept: boolean; at: number; currency: string }) =>
  api<Agreement>('agreement/answer', answer);
