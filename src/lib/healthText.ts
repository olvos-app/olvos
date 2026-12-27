// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A data check’s issue in the page language, by the key and count the server sends; without a known key, as sent.
import '../i18n/text/health';

import { useTranslation } from 'react-i18next';

export type IssueWords = {
  id: string;
  title: string;
  detail: string;
  action: { label: string; route: string };
  key?: string;
  params?: { count?: number; limit?: boolean };
};

export function useIssueText() {
  const { t, i18n } = useTranslation('health');
  return (issue: IssueWords) => {
    const area = issue.id.split(':')[0];
    const base = issue.key ? `issues.${issue.key}` : '';
    const known = Boolean(base) && i18n.exists(`health:${base}.title`);
    return {
      title: known ? t(`${base}.title` as never) : issue.title,
      detail: known
        ? t(`${base}.${issue.params?.limit ? 'detailLimit' : 'detail'}` as never, { count: issue.params?.count ?? 0 })
        : issue.detail,
      action: i18n.exists(`health:actions.${area}`) ? t(`actions.${area}` as never) : issue.action.label,
    };
  };
}
