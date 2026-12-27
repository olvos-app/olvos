// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An alert's words in a language, shared by the page and server notifications; `t` looks up alerts → items.
// An alert without a key keeps the English it came with.
/**
 * @param {{ key?: string, params?: Record<string, unknown>, title: string, detail: string, notificationDetail?: string, action: { label: string } }} alert
 * @param {(key: string, values?: Record<string, unknown>) => string} t
 */
export function alertText(alert, t) {
  const { key, params = {} } = alert;
  if (!key) {
    return {
      title: alert.title,
      detail: alert.detail,
      notification: alert.notificationDetail ?? alert.detail,
      action: alert.action.label,
    };
  }
  const values = { ...params, name: params.name ?? t(`unnamed.${key.replace(/[A-Z].*$/, '')}`) };
  const base = `items.${key}`;
  let detail = t(`${base}.detail`, values);
  if (params.record === 'enough') detail = `${detail} ${t('record', values)}`;
  else if (params.record === 'few') detail = `${detail} ${t('recordFew')}`;
  if (params.record) detail = `${detail} ${t('signalNote')}`;
  const notification = params.figures ? t(`items.${key}.figures`, values) : detail;
  return { title: t(`${base}.title`, values), detail, notification, action: t(`${base}.action`) };
}
