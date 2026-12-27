// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The first screen when no AI provider is ready: one line of what it does, one way to set it up, two lines of trust.
import '../../i18n/text/assistant';

import { Eye, ShieldCheck, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useRoute } from '../../app/router';
import { Button } from '../../components/ui/primitives/button';
import { assistantSession } from '../../lib/assistantSession';

/** Before any provider is set up: what the assistant does, and the way to set one up. */
export function AssistantSetup() {
  const { t } = useTranslation('assistant');
  const { navigate } = useRoute();
  return (
    <section className="assistant-setup compact">
      <span className="assistant-avatar large" aria-hidden="true">
        <Sparkles size={22} />
      </span>
      <h2>{t('welcome')}</h2>
      <p>{t('notSetUp')}</p>
      <ul className="assistant-features">
        {SETUP_FEATURES.map(({ key, Icon }) => (
          <li key={key}>
            <span className="assistant-feature-icon" aria-hidden="true">
              <Icon size={16} />
            </span>
            <span>{t(`features.${key}.title`)}</span>
          </li>
        ))}
      </ul>
      <Button
        variant="primary"
        onClick={() => {
          // The panel steps aside for Settings: on a phone it would cover the page.
          assistantSession.setOpen(false);
          navigate('settings', 'assistant');
        }}
      >
        {t('setUp')}
      </Button>
      <small className="muted">{t('localHint')}</small>
    </section>
  );
}

const SETUP_FEATURES = [
  { key: 'read', Icon: Eye },
  { key: 'private', Icon: ShieldCheck },
] as const;
