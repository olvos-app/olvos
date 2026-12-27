// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Links a server setting to the setup guide's steps; the interface never asks people to edit environment variables.
import { ArrowUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const GUIDE = `${APP_REPOSITORY}/blob/main/docs/self-hosting.md`;
export type GuideSection =
  | 'sign-in-and-two-factor'
  | 'connecting-sources'
  | 'a-household-members-with-their-own-sign-in'
  | 'connect-an-ai-client-optional-mcp'
  | 'read-only-rest-api-optional'
  | 'alert-delivery-optional'
  | 'asking-from-signal-optional'
  | 'settings';

export function SetupGuide({ section }: { section: GuideSection }) {
  const { t } = useTranslation();
  return (
    <a className="setup-guide" href={`${GUIDE}#${section}`} target="_blank" rel="noopener noreferrer">
      {t('setupGuide')}
      <ArrowUpRight size={13} aria-hidden />
    </a>
  );
}
